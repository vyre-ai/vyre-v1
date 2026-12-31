// The Mac's sandbox (S8): a Seatbelt profile per session, run with sandbox-exec. Deny by default; the process may read the system and the program it runs, read and write the person's work folders
// and one scratch folder, and reach the network only at the egress proxy's port on loopback. The kernel enforces that last rule, so a process that ignores the proxy variables has nowhere to go.
// Paths in a profile are strings in a language that has quotes and parentheses; validateSpec has already refused a path with either, and sbplString escapes anyway.
import fs from "node:fs";
import path from "node:path";
import { proxyEnv } from "./docker.ts";
import { linkFolder } from "./link-folder.ts";
import { validateSpec } from "./policy.ts";
import type { Checked, PolicyOptions } from "./policy.ts";
import { SandboxError } from "./types.ts";
import type { EngineAccess } from "./engine-access.ts";
import { keptPlaces, placesOf } from "./self-run.ts";
import type { Roots, SandboxSpec } from "./types.ts";

/** Folders every program needs to start and run. Read only. */
export const SYSTEM_READ: readonly string[] = [
  "/usr/lib",
  "/usr/bin",
  "/usr/sbin",
  "/usr/share",
  "/usr/libexec",
  "/bin",
  "/sbin",
  "/System/Library",
  "/Library/Frameworks",
  "/Library/Preferences/Logging",
  "/private/var/db/dyld",
  "/private/var/db/timezone",
  "/private/etc/ssl",
  "/private/etc/ssl",
  "/Library/Apple/System",
];
/** The one directory opened as a literal, not as a tree: macOS 26 aborts every process at startup (SIGABRT) unless it can open `/`. What is under `/` stays closed. */
export const ROOT_DIR_LITERAL = "/";
const DEVICES_READ = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/tty"];

/** A string for a profile. A control character or a line break is refused; a backslash and a quote are escaped. */
export function sbplString(s: string): string {
  if (/[\u0000-\u001f\u007f]/u.test(s))
    throw new SandboxError("sandbox.policy", "a profile string may not hold a control character");
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Where a path really is: links followed, capitals as on the disk. What is not there, or does not say where it is, is taken from the folder above it. */
function realPlace(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    const up = path.posix.dirname(p);
    return up === p ? p : path.posix.join(realPlace(up), path.posix.basename(p));
  }
}

/** The closed folders by their name, and where a name leads into something open: the kernel looks at the real place, not at the link. */
function closedPlaces(a: EngineAccess): string[] {
  const real = a.deny.map(realPlace).filter((d) => [...a.rw, ...(a.ro ?? [])].some((r) => d === r || d.startsWith(`${r}/`)));
  return [...new Set([...a.deny, ...real])];
}

/** Every folder above these. */
function above(closed: readonly string[]): string[] {
  const all = new Set<string>();
  for (const c of closed) for (let d = path.posix.dirname(c); d !== "/" && d !== "."; d = path.posix.dirname(d)) all.add(d);
  return [...all];
}

export interface SeatbeltOptions {
  /** Where the egress proxy listens on loopback. */
  proxyPort: number;
  /** Extra read-only folders for the program being run (the CLI's own install folder). Validated like a mount. */
  programRead?: readonly string[];
  /** Never written, also inside a folder that is open for writing: the Node that Vyre itself runs with. This opens nothing for reading. */
  fixed?: readonly string[];
  /** What the engine may touch besides its work folder (engine-access.ts): the person's folders, package locations, configs, the SSH agent, and what stays closed. */
  access?: EngineAccess;
}

export function seatbeltProfile(checked: Checked, o: SeatbeltOptions): string {
  if (!Number.isInteger(o.proxyPort) || o.proxyPort < 1 || o.proxyPort > 65535)
    throw new SandboxError("sandbox.policy", "the proxy port is not a port");
  const lines: string[] = [
    "(version 1)",
    "(deny default)",
    ";; a program may start programs and threads, signal itself, and read how the machine is built",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow signal (target self))",
    "(allow sysctl-read)",
    "(allow file-read-metadata)",
    '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.logd") (global-name "com.apple.system.notification_center") (global-name "com.apple.trustd.agent"))',
    ";; the root directory itself, not what is under it (macOS 26 aborts every process at startup without it)",
    `(allow file-read* (literal ${sbplString(ROOT_DIR_LITERAL)}))`,
    ";; the system, read only",
    `(allow file-read* ${[...new Set([...SYSTEM_READ, ...(o.programRead ?? [])])].map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
    `(allow file-read* ${DEVICES_READ.map((p) => `(literal ${sbplString(p)})`).join(" ")})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/tty"))',
  ];
  const a = o.access;
  const closed = a ? closedPlaces(a) : [];
  const tools = a?.tools ?? [];
  const fixed = o.fixed ?? [];
  if (a) {
    // later rules win: the folders and package locations open, then what stays closed inside them, then the configs read inside a closed folder (known_hosts), then the turn's own folders below
    if (a.rw.length > 0)
      lines.push(
        ";; the person's added folders and package locations",
        `(allow file-read* file-write* ${a.rw.map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
      );
    const ro = a.ro ?? [];
    if (ro.length > 0)
      lines.push(
        ";; too much in it to close one by one: read only as a whole, and what is open inside it opens again",
        ...[...ro, ...a.rw.filter((p) => ro.some((r) => p.startsWith(`${r}/`)))]
          .sort((x, y) => x.length - y.length)
          .map((p) => (ro.includes(p) ? `(allow file-read* (subpath ${sbplString(p)}))\n(deny file-write* (subpath ${sbplString(p)}))` : `(allow file-write* (subpath ${sbplString(p)}))`)),
      );
    if (closed.length > 0)
      lines.push(
        ";; closed whatever else is open: Vyre's data folder, key stores, credential stores, browser profiles",
        `(deny file-read* file-write* ${closed.map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
      );
    if (a.roFiles.length > 0)
      lines.push(
        ";; configs, read only",
        `(allow file-read* ${a.roFiles.map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
      );
    if (tools.length > 0)
      lines.push(
        ";; Apple's developer tools: read and run, never changed, also when the person added the folder they are in",
        `(allow file-read* ${tools.map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
        `(deny file-write* ${tools.map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
      );
    if (a.sshAuthSock)
      lines.push(
        ";; the SSH agent: git over SSH signs with the person's keys, which stay with the agent",
        `(allow network-outbound (remote unix-socket (subpath ${sbplString(a.sshAuthSock)})))`,
      );
  }
  if (fixed.length > 0)
    lines.push(
      ";; the Node that Vyre runs with: never changed, also where the tools around it are",
      `(deny file-write* ${fixed.map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
    );
  lines.push(";; the person's folders");
  for (const m of checked.mounts)
    lines.push(
      m.mode === "rw"
        ? `(allow file-read* file-write* (subpath ${sbplString(m.host)}))`
        : `(allow file-read* (subpath ${sbplString(m.host)}))`,
    );
  if (checked.scratch !== undefined)
    lines.push(
      `(allow file-read* file-write* (subpath ${sbplString(checked.scratch)}))`,
      ";; Vyre's own check of a command lives in there: never written, also not by another name",
      `(deny file-write* file-link file-clone (subpath ${sbplString(linkFolder(checked.scratch))}))`,
    );
  // The rules go by name. Renamed, swapped or cloned, the folder above a closed one would carry it to a name nobody closed, and the next turn could read it.
  const held = above([...closed, ...tools, ...(checked.scratch !== undefined ? [linkFolder(checked.scratch)] : []), ...fixed]);
  if (held.length > 0)
    lines.push(
      ";; no folder above a closed one, above the tools or above Vyre's check is renamed, removed or cloned",
      `(deny file-write-unlink file-clone ${held.map((p) => `(literal ${sbplString(p)})`).join(" ")})`,
    );
  if (a && a.keep.length > 0) {
    const kept = keptPlaces(a.keep);
    const links = new Set([...kept.links, ...a.deny.flatMap((p) => placesOf(p).links)]);
    const names = new Set([...a.keep.map((k) => k.path), ...kept.places.map((k) => realPlace(k.path))]);
    const over = [...new Set([...above([...names, ...links, ...closed]), ...links])].map((p) => `(literal ${sbplString(p)})`).join(" ");
    lines.push(
      ";; what this computer runs by itself is never written, also not by another name: nothing above it is renamed, or made a link to elsewhere",
      `(deny file-write* ${[...names].map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
      `(deny file-write-unlink ${over})`,
      `(deny file-write-create (require-all (vnode-type SYMLINK) (require-any ${over})))`,
    );
  }
  // A unix socket in the scratch folder is how the engine reaches Vyre's MCP endpoint from inside (ruling 61): no network hole, one path.
  if (checked.scratch !== undefined)
    lines.push(
      ";; unix sockets in the scratch folder only",
      `(allow network-outbound (remote unix-socket (subpath ${sbplString(checked.scratch)})))`,
    );
  lines.push(
    ";; the only way out: the egress proxy, on loopback",
    `(allow network-outbound (remote ip ${sbplString(`localhost:${o.proxyPort}`)}))`,
    // A sandbox inside this one cannot start (sandbox_apply: Operation not permitted), and a tool that finds sandbox-exec tries it and fails: Homebrew does, so `brew install` failed on a
    // person's own Mac. Hidden, a tool sees no sandbox to nest and runs as it does elsewhere, still inside this profile (lane l-runson, found on the desktop CI's macOS run).
    ";; no sandbox inside this one: sandbox-exec is not there",
    `(deny file-read* process-exec (literal ${sbplString(HIDDEN_SANDBOX_EXEC)}))`,
    "",
  );
  return lines.join("\n");
}

/** What the profile hides (a deny, never an allow): the sandbox-exec a tool would try to nest a sandbox with. */
export const HIDDEN_SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export interface WrappedCommand {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  enforcement: { files: "kernel"; network: "kernel" };
}

/** `sandbox-exec -p <profile> -- argv`, with the proxy variables set. */
export function seatbeltCommand(
  spec: SandboxSpec,
  roots: Roots,
  argv: readonly string[],
  o: SeatbeltOptions,
  policy?: PolicyOptions,
): WrappedCommand {
  if (argv.length === 0) throw new SandboxError("sandbox.policy", "nothing to run");
  const checked = validateSpec(spec, roots, policy);
  const proxy = `http://127.0.0.1:${o.proxyPort}`;
  return {
    cmd: "/usr/bin/sandbox-exec",
    args: ["-p", seatbeltProfile(checked, o), "--", ...argv],
    env: { ...(spec.env ?? {}), ...proxyEnv(proxy) },
    enforcement: { files: "kernel", network: "kernel" },
  };
}
