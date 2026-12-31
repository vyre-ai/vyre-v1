// The Linux person's sandbox with a wall (S8, spec 4.17, ARCH 6.6): bubblewrap with its own network namespace and nothing in it but loopback. bwrapCommand shares the machine's network and steers it
// with proxy variables, which a process can unset; this has no network to share. The one way out is the unix socket of the egress proxy, bound read-only in a folder of its own, with a bridge program
// that listens on 127.0.0.1:3128 inside the namespace and passes each connection to the socket. The bridge is the first thing bwrap runs and it starts the command, so it is up before the command is,
// and ends when the command does. Files are enforced by the kernel as before; the network is now enforced by the kernel too: `enforcement.network` is "kernel".
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { proxyEnv } from "../docker.ts";
import { identityBinds } from "../identity.ts";
import type { Who } from "../identity.ts";
import { linkFolder } from "../link-folder.ts";
import { validateSpec } from "../policy.ts";
import type { PolicyOptions } from "../policy.ts";
import { SandboxError } from "../types.ts";
import type { CredentialFile, ExecResult, ExecSpec, Roots, Sandbox, SandboxSpec } from "../types.ts";
import { toolProxyEnv } from "../egress-policy.ts";
import { sshFiles } from "../engine-access.ts";
import type { EngineAccess } from "../engine-access.ts";
import { closedOf, opensAt, placesOf } from "../self-run.ts";
import type { Mount } from "../self-run.ts";
import { GUEST_BRIDGE, GUEST_CONNECT, GUEST_DIR, GUEST_PORT, GUEST_SOCKET } from "./guest.ts";
import { startNetWall } from "./host.ts";
import type { NetWall, NetWallOptions } from "./host.ts";

const SYSTEM_RO: readonly string[] = [
  "/usr",
  "/etc/ssl",
  "/etc/ca-certificates",
  "/etc/resolv.conf",
  "/etc/hosts",
  "/etc/nsswitch.conf",
  "/etc/localtime",
];
const HOME = "/home/agent";
/** bwrap is started with an empty environment, so it must be found by path (an empty PATH finds nothing). */
const BWRAP = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"].find((p) => fs.existsSync(p)) ?? "bwrap";

export interface BwrapWallOptions {
  /** The folder startNetWall made (socket and bridge). */
  wallDir: string;
  /** The Node that runs the bridge. Default: the one running this process. */
  node?: string;
  /** Extra read-only folders for the program being run. */
  programRead?: readonly string[];
  /** A folder inside the scratch folder that is bound where the sandbox's home is, instead of an empty one: the engine's sign-in files are in it. */
  home?: string;
  /**
   * The system's /bin, /sbin and /lib are folders of their own (Alpine), not links into /usr: they are bound read-only as they are. Default: links into /usr (merged-/usr distributions).
   * Without this, Alpine's loader (/lib/ld-musl-*.so.1) is not where its programs look, and nothing starts.
   */
  splitUsr?: boolean;
  /** The user the sandbox runs as (its uid and gid get the name `agent`). Default: the process's own. */
  identity?: Who;
  /** What the engine may touch besides its work folder (engine-access.ts). */
  access?: EngineAccess;
  /** The PATH the program would have outside, which access.pathAdd goes in front of. Default: the sandbox's own. */
  basePath?: string;
}

/**
 * The folders between an open one and something closed (or read only) inside it, outermost first. Each is bound onto itself: the system refuses to rename or remove a folder something is mounted on. Without
 * this a program moves `~/.local/share` away, and the next turn closes the old name while Vyre's data lies open under the new one.
 */
function heldBetween(mounts: readonly Mount[], shut: readonly string[]): Mount[] {
  const held = new Set<string>();
  for (const d of shut) {
    if (!opensAt(mounts, d) || !fs.existsSync(d)) continue;
    for (let p = path.posix.dirname(d); opensAt(mounts, p) && !held.has(p); p = path.posix.dirname(p)) held.add(p);
  }
  // in a folder that is read only nothing is moved, and a mount holds itself
  return [...held].filter((p) => opensAt(mounts, p)!.rw && !mounts.some((m) => m.path === p)).map((p) => ({ path: p, from: p, rw: true }));
}

export interface WalledCommand {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  enforcement: { files: "kernel"; network: "kernel" };
}

/**
 * Node's own file, when it is not one of the system's (an Actions toolcache, a version manager): the wall opens that one file. Never the folder it is in: around ~/bin/node that is the home, around
 * /bin/node the whole disk. An AI program installed beside Node is opened by its own folder (programRead).
 */
function nodeFile(node: string): string | undefined {
  return ["/usr/", "/bin/", "/sbin/"].some((d) => node.startsWith(d)) ? undefined : node;
}

export function bwrapWallCommand(
  spec: SandboxSpec,
  roots: Roots,
  argv: readonly string[],
  o: BwrapWallOptions,
  policy?: PolicyOptions,
): WalledCommand {
  if (argv.length === 0) throw new SandboxError("sandbox.policy", "nothing to run");
  const checked = validateSpec(spec, roots, policy);
  const node = o.node ?? process.execPath;
  // --unshare-all and no --share-net: a new network namespace, which bwrap brings loopback up in and nothing else.
  const a: string[] = ["--die-with-parent", "--new-session", "--unshare-all", "--cap-drop", "ALL"];
  const ownNode = nodeFile(node);
  // without a slash at the end or "..", so that a folder is known as the closed one it is
  const programs = (o.programRead ?? []).map((p) => path.posix.resolve(p));
  for (const p of [...SYSTEM_RO, ...(ownNode ? [ownNode] : []), ...programs]) a.push("--ro-bind-try", p, p);
  a.push(
    ...identityBinds(o.identity, [
      ...checked.mounts.filter((m) => m.mode === "rw").map((m) => m.host),
      ...(checked.scratch !== undefined ? [checked.scratch] : []),
      ...(o.home !== undefined ? [o.home] : []),
      ...(o.access?.rw ?? []),
    ]),
  );
  if (o.splitUsr === true) for (const p of ["/bin", "/sbin", "/lib", "/lib64"]) a.push("--ro-bind-try", p, p);
  else
    a.push(
      "--symlink",
      "usr/bin",
      "/bin",
      "--symlink",
      "usr/sbin",
      "/sbin",
      "--symlink",
      "usr/lib",
      "/lib",
      "--symlink",
      "usr/lib64",
      "/lib64",
    );
  a.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp");
  if (o.home !== undefined) {
    if (checked.scratch === undefined || !(o.home === checked.scratch || o.home.startsWith(`${checked.scratch}/`)))
      throw new SandboxError("sandbox.policy", "the home folder must be inside the scratch folder");
    a.push("--bind", o.home, HOME);
  } else a.push("--tmpfs", HOME);
  const acc = o.access;
  if (acc) {
    // the person's folders and package locations; then over them what stays closed (an empty folder over a folder, /dev/null over a file); then the configs; the work folder and scratch follow
    const { mounts, stops, deny, keep } = closedOf(acc);
    // Node last: where the tools' folders are open for writing, the program that runs the next wall still stays as it is
    const ro = [...acc.roFiles, ...(ownNode ? [ownNode] : [])].map((p) => (opensAt(mounts, p) ? placesOf(p, stops).real : p));
    // only what is there can be closed: an empty folder that means nothing is made, a file that is missing is not, because an empty one could change how the person's terminal starts (put-aside.ts looks after those)
    for (const k of keep) if (k.make && !fs.existsSync(k.path)) fs.mkdirSync(k.path, { recursive: true });
    // the outer ones first: a mount hides what was mounted inside it before
    const held = heldBetween(mounts, [...deny, ...ro, ...keep.map((k) => k.path), ...mounts.map((m) => m.path)]);
    const how = (m: Mount): string => (!m.rw ? "--ro-bind-try" : held.includes(m) ? "--bind" : "--bind-try");
    for (const m of [...mounts, ...held].sort((x, y) => x.path.length - y.path.length)) a.push(how(m), m.path, m.path);
    // before what is denied: a folder closed as a whole can have the data folder in it, and mounted later it would show it again
    for (const k of keep) a.push("--ro-bind-try", k.path, k.path);
    const opened = [...stops, ...programs];
    const close = (d: string): void => {
      if (!fs.existsSync(d)) return;
      if (fs.statSync(d).isDirectory()) a.push("--tmpfs", d);
      else a.push("--ro-bind", "/dev/null", d);
    };
    for (const d of deny)
      if (opened.some((r) => d === r || d.startsWith(`${r}/`) || r.startsWith(`${d}/`))) close(d);
    // the AI programs Vyre installed itself lie inside its data folder, which was just closed: that one folder opens again, read only, and what is closed inside it closes again
    for (const p of programs) {
      if (!deny.some((d) => p.startsWith(`${d}/`))) continue;
      a.push("--ro-bind-try", p, p);
      for (const d of deny) if (d.startsWith(`${p}/`)) close(d);
    }
    for (const p of ro) a.push("--ro-bind-try", p, p);
    if (acc.sshAuthSock && fs.existsSync(acc.sshAuthSock)) a.push("--bind", acc.sshAuthSock, acc.sshAuthSock);
  }
  for (const m of checked.mounts) a.push(m.mode === "rw" ? "--bind" : "--ro-bind", m.host, m.host);
  if (checked.scratch !== undefined) {
    const link = linkFolder(checked.scratch);
    a.push("--bind", checked.scratch, checked.scratch, "--ro-bind", link, link);
  }
  a.push("--ro-bind", o.wallDir, GUEST_DIR);
  const basePath = o.basePath ?? `${ownNode ? `${path.posix.dirname(ownNode)}:` : ""}/usr/local/bin:/usr/bin:/bin`;
  const env: Record<string, string> = {
    ...(spec.env ?? {}),
    ...(acc?.env ?? {}),
    ...(acc?.sshAuthSock ? { SSH_AUTH_SOCK: acc.sshAuthSock } : {}),
    HOME,
    PATH: [...(acc?.pathAdd ?? []), basePath].join(":"),
    LANG: "C.UTF-8",
    // the proxy for every tool, and git+ssh through the bridge's CONNECT helper (the wall has no other way out)
    ...toolProxyEnv(`http://127.0.0.1:${GUEST_PORT}`, {
      node,
      helper: GUEST_CONNECT,
      port: GUEST_PORT,
      ...sshFiles(acc, `${HOME}/.vyre-known-hosts`),
    }),
  };
  // bwrap builds the new root as a writable tmpfs; nothing may be written on it. The binds above are their own mounts and stay as asked.
  a.push("--remount-ro", "/");
  a.push("--clearenv");
  for (const [k, v] of Object.entries(env)) a.push("--setenv", k, v);
  a.push(
    "--chdir",
    checked.mounts[0]?.host ?? HOME,
    "--",
    node,
    GUEST_BRIDGE,
    GUEST_SOCKET,
    String(GUEST_PORT),
    "--",
    ...argv,
  );
  return { cmd: "bwrap", args: a, env: {}, enforcement: { files: "kernel", network: "kernel" } };
}

export type WalledBwrapSandbox = Sandbox & {
  readonly network: "wall";
  readonly enforcement: WalledCommand["enforcement"];
  readonly proxyPort: number;
};

export interface WalledBwrapDeps {
  roots: Roots;
  policy?: PolicyOptions;
  egress?: NetWallOptions["egress"];
  baseDir?: string;
  node?: string;
  programRead?: readonly string[];
  /** The bwrap program. Default: the first of /usr/bin/bwrap, /usr/local/bin/bwrap, /bin/bwrap that exists. */
  bwrap?: string;
}

/** A Sandbox over bwrap with the wall: each exec is one bwrap process with its own namespaces; the proxy and its socket live until stop(). */
export async function startWalledBwrapSandbox(spec: SandboxSpec, deps: WalledBwrapDeps): Promise<WalledBwrapSandbox> {
  if (spec.kind !== "bwrap") throw new SandboxError("sandbox.policy", "this is the bwrap sandbox");
  validateSpec(spec, deps.roots, deps.policy);
  const wall: NetWall = await startNetWall({
    allow: spec.egressHosts,
    ...(spec.egressRule ? { rule: spec.egressRule } : {}),
    ...(deps.egress ? { egress: deps.egress } : {}),
    ...(deps.baseDir ? { baseDir: deps.baseDir } : {}),
  });
  const bwrap = deps.bwrap ?? BWRAP;
  const opts: BwrapWallOptions = {
    wallDir: wall.dir,
    ...(deps.node ? { node: deps.node } : {}),
    ...(deps.programRead ? { programRead: deps.programRead } : {}),
  };
  let stopped = false;
  const proxyEnvVars = proxyEnv(`http://127.0.0.1:${GUEST_PORT}`);
  const sandbox: WalledBwrapSandbox = {
    id: spec.id,
    kind: "bwrap",
    network: "wall",
    enforcement: { files: "kernel", network: "kernel" },
    proxyPort: wall.proxyPort,
    env: () => ({ ...(spec.env ?? {}), HOME, ...proxyEnvVars }),
    exec(e: ExecSpec): Promise<ExecResult> {
      if (stopped) return Promise.reject(new SandboxError("sandbox.stopped", "the sandbox is stopped"));
      if (e.argv.length === 0) return Promise.reject(new SandboxError("sandbox.policy", "nothing to run"));
      const w = bwrapWallCommand(
        { ...spec, env: { ...(spec.env ?? {}), ...(e.env ?? {}) } },
        deps.roots,
        e.argv,
        opts,
        deps.policy,
      );
      return new Promise((resolve) => {
        // bwrap itself is started with an empty environment: a process inside can read pid 1's, which is bwrap's own.
        const p = spawn(bwrap, w.args, { env: w.env, stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "",
          stderr = "",
          timedOut = false;
        p.stdout.on("data", (d) => (stdout += d));
        p.stderr.on("data", (d) => (stderr += d));
        const t = setTimeout(() => {
          timedOut = true;
          p.kill("SIGKILL");
        }, e.timeoutMs ?? 600_000);
        p.on("error", (err) => {
          clearTimeout(t);
          resolve({ exitCode: null, stdout, stderr: `${stderr}${err.message}`, timedOut });
        });
        p.on("close", (code) => {
          clearTimeout(t);
          resolve({ exitCode: code, stdout, stderr, timedOut });
        });
      });
    },
    async putCredentials(_files: readonly CredentialFile[]): Promise<void> {
      throw new SandboxError(
        "sandbox.unsupported",
        "credentials go to a bwrap sandbox through the credential store, not here",
      );
    },
    async wipeCredentials(): Promise<void> {},
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      await wall.close();
    },
  };
  return sandbox;
}
