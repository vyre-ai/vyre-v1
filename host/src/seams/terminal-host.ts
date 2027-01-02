// The terminal module's host seam: the module exports `hostSeams = { setTerminalHost }` and the daemon hands it this half. The module never spawns a process, so this machine's way of running
// tmux (and a plain shell where tmux is not installed, as on a Mac) comes from here, with which sessions live on this machine and where a person's turn runs.
//   runsHere   a terminal on the person's computer lives here when this daemon is that computer (the device role: the desktop app's own daemon, which also serves a Personal Space).
//              The Space server and agent computers are other paths and are not opened here.
//   place      where a person's turn runs, read as that person: engine.placement.decide and whether the agent has a computer, plus the person's computer this daemon is.
// A command runs with a small environment of its own (home, user, shell, path, language), never the daemon's, so nothing the daemon was started with reaches it.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { realClock } from "../../../kernel/src/clock/index.ts";

type Target = {
  host: "agent_computer" | "space_server" | "device";
  agentId?: string;
  computerId?: string;
  deviceId?: string;
};
type ExecResult = { code: number; stdout: string; stderr: string };
type ShellRun = (a: {
  command: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  clean?: boolean;
  justAsked?: boolean;
  onData(text: string): void;
  signal: AbortSignal;
}) => Promise<{ exitCode: number | null }>;
export interface TurnPlaceShape {
  team: boolean;
  agentComputer: boolean;
  runsOn: "device" | "agent_computer" | "server" | "space";
  deviceId?: string;
  /** The person's computers linked to this server (modules/terminal/projections.ts TurnPlace). */
  computers?: ReadonlyArray<{ deviceId: string; name: string }>;
}

/** What the terminal module's setTerminalHost takes (modules/terminal/impl.ts TerminalHostSeam). */
export interface TerminalHostSeamShape {
  /** `stdin`: what the program reads on its standard input (a command's values, for tmux load-buffer), so a value is never in a program's arguments. */
  exec(argv: readonly string[], o?: { stdin?: string; timeoutMs?: number; tail?: number }): Promise<ExecResult>;
  control(session: string, onLine: (line: string) => void): () => void;
  shell: ShellRun;
  home: string;
  /** Where tmux is on this computer, for a session's shell to fetch a command's values from it even when its own PATH lacks it (a login shell on a Mac without Homebrew's PATH). */
  tmuxPath?: string;
  /** This daemon's mark in the names of its tmux values buffers: two daemons on one computer share the person's tmux server, and each sweeps only its own. */
  mark?: string;
  runsHere(target: Target): boolean;
  place(a: { space: string; threadId?: string; agentId: string; person: string }): Promise<TurnPlaceShape | null>;
  /** Is this computer that person's own? An agent works on it only on the word of that person (modules/terminal/device-lock.ts). */
  ownsDevice(person: string, deviceId?: string): "yes" | "no" | "unknown" | "server";
  /** A server only: how a command runs on a person's linked computer, and its home folder. */
  remote?(deviceId: string, person: string): { run: ShellRun; home: string } | null;
  putBytes?(url: string, bytes: Uint8Array): Promise<void>;
  /** Did the person say yes to this very step, in work that words from outside may have had a hand in (daemon/check-hook.ts)? */
  /** The computer a terminal is on, by its id: for the line a person says yes under. */
  hostOf?(terminalId: string): "agent_computer" | "device" | undefined;
  look?(step: { thread: string; agentId: string; person: string; cap: string; input: unknown; own?: boolean }): Promise<"go" | "stop" | "ask">;
  /** The Space's Vault for a #Handle.field in a command (engine-session.ts source): the vault.use check as the agent for the person, then the value. */
  values?: ValuesShape;
  /** Agent workspaces on this machine, when it can run them (modules/terminal/impl.ts WorkspaceConfig). */
  workspaces?: WorkspacesConfig;
}

export type ValuesShape = {
  lookup(
    handle: string,
    who: { agentId: string; asker: string; where: "host" | "device" | "computer" },
  ): Promise<
    | { kind: "value"; itemId: string; value: string; spaceOnly: boolean; injectIntoDeployments: boolean }
    | { kind: "unknown" }
    | {
        kind: "denied";
        reason:
          | "no_access"
          | "provider_label"
          | "other"
          | "team_agent"
          | "team_shared"
          | "team_unknown_agent"
          | "person_cannot_see"
          | "needs_approval";
      }
  >;
};

/** Where Docker is and which image is the agent workspace; the module builds the manager from it (agent workspaces, 6 Nov). */
export interface WorkspacesConfig {
  /** The Docker Engine socket. Default /var/run/docker.sock. */
  socketPath?: string;
  /** A Team server: the container runner's socket and its token, read again on each call. */
  runner?: { socket: string; token(): string };
  /** The Space's "Internet address" (host/src/daemon/internet-host.ts): the proxy address a workspace is told, and the container vyred runs in, which joins its network as the one way out. */
  door?: () => string | null;
  ingress?: string;
  alias?: string;
  /** A Vyre server: the socket of the key helper beside it (compose.server.yml), which holds a saved key while a command uses it. */
  keyHelper?: string;
  /** The workspace image of this release (VYRE_WORKSPACE_IMAGE, from images.lock). Default vyre/agent-workspace:1. */
  image?: string;
  /** Minutes of no use before a workspace sleeps, in ms. Default 10 minutes. */
  idleMs?: number;
  /** The Space these workspaces are this daemon's for (the vyre.space label): another daemon on the same Docker never sleeps, removes or releases them. */
  owner?: string;
  /** Is this agent this Space's? Workspaces made before the Space label are claimed only by the Space whose agent they are. */
  ownsAgent?: (agentId: string) => boolean;
  /** Asked before every make or wake: throws for an agent in Trash. */
  admit?: (a: { agentId: string; state: "create" | "wake" }) => Promise<void> | void;
  /** Is this agent in Trash now (agents_agent.deletedAt)? undefined when it cannot be told (third look T2). */
  inTrash?: (agentId: string) => boolean | undefined;
  /** Where mirrors are rooted in Files (agent and project folders, a folder's ancestors, a file's folder): a Files change brings forward only the mirrors it touches. */
  folders?: {
    agentRoot(agentId: string): string | null;
    projectRoot(projectId: string): string | null;
    ancestors(folderId: string): string[] | null;
    ofFile(fileId: string): string | null;
  };
  /** Does this agent have a turn running now? Making room never puts its workspace to sleep while it does. */
  inTurn?: (agentId: string) => boolean | undefined;
  /** The mirror of each agent's folder in Files onto ~/Vyre in its workspace: the computers module's home sync and tar reader, made by the daemon as the agent principal. Omitted: no mirror. */
  home?: {
    sync(o: { agentId: string; computerId: string; fs: never; manifest: string }): {
      pass(): Promise<{ failed: number }>;
    };
    readTar(tar: Uint8Array): never;
    manifest(agentId: string): string;
    /** The mirror of a project's shared folder with its folder in Files, every call as the named agent; null when the project has no folder. */
    syncProject?(o: {
      projectId: string;
      agentId: string;
      fs: never;
      manifest: string;
    }): { pass(): Promise<{ failed: number }> } | null;
    projectManifest?(projectId: string): string;
    intervalMs?: number;
  };
  /** Room on the host: asked before a workspace starts, told when one stops (the computers module's capacity, over host calls). `nodeId` names a server that joined. Omitted: no limit but Docker's. */
  capacity?: {
    claim(agentId: string, nodeId?: string): Promise<{ state: "running" | "waiting"; line?: string }>;
    release(agentId: string, nodeId?: string): Promise<void>;
  };
  /** Servers that joined the Space, where an agent's workspace goes when the Space has no container runtime of its own (a Personal Space on a computer without Docker, or a server added for room). */
  nodes?: {
    ask(nodeId: string, kind: string, input: unknown, timeoutMs?: number): Promise<unknown>;
    place(agentId: string): Promise<string | null>;
    /** Is the server's link to the Space private (compute-stream secure)? A Vault value goes to its workspaces only then. */ secure?(
      nodeId: string,
    ): boolean;
  };
  /** The projects an agent is on, so their shared folders are mounted. */
  projectsOf?(agentId: string): Promise<readonly string[]> | readonly string[];
  /** The projects of this agent a person is on and whether they may write there: what a person who uses the agent without owning it reaches under ~/projects. */
  projectAccessOf?(
    agentId: string,
    person: string,
  ): Promise<ReadonlyArray<{ id: string; write: boolean }>> | ReadonlyArray<{ id: string; write: boolean }>;
  log?(level: "info" | "warn", msg: string, attrs?: Record<string, unknown>): void;
}

export interface TerminalHostDeps {
  /** This daemon's roles: "device" means it is a person's computer. */
  roles: readonly string[];
  /** A Team Space (anything but personal). */
  team: boolean;
  /** Run a read as this person through the invoke pipeline; null when it did not answer ok. */
  readAs(person: string, cap: string, input: unknown): Promise<unknown>;
  /** The person's computer as this Space knows it (their newest desktop app or daemon), when this daemon is it. */
  computerOf(person: string): string | undefined;
  /** Whose computer this daemon runs on, when it is a person's; null when that is not certain. */
  deviceOwner(): string | null;
  /** People's own computers linked to this Space (compute-stream): a server's way to run a command on one. */
  links?: {
    devices(person?: string): ReadonlyArray<{ nodeId: string; deviceId: string; person: string; name?: string; home?: string }>;
    shell(
      nodeId: string,
      spec: {
        person: string;
        command: string;
        cwd: string;
        env: Readonly<Record<string, string>>;
        clean?: boolean;
        onData(text: string): void;
        signal: AbortSignal;
      },
    ): Promise<{ exitCode: number | null }>;
    /** Whose computer this device is, as the Space registered it, linked now or not. */
    personOf(deviceId: string): string | null;
  };
  /** Bytes into an upload slot of this Space, for a file brought from a person's computer. */
  putBytes?(url: string, bytes: Uint8Array): Promise<void>;
  look?: TerminalHostSeamShape["look"];
  hostOf?: TerminalHostSeamShape["hostOf"];
  /** Defaults: the environment and home folder of this process's user. */
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Agent workspaces on this machine: given when it has a container runtime the Space may use (a Team server's runner or socket). Omitted: agents' commands go where their turn runs. */
  workspaces?: Omit<WorkspacesConfig, "image"> & { image?: string };
  /** The Space's Vault for handles in commands. Omitted: a handle stays text. */
  values?: ValuesShape;
  /** The daemon's data folder: its tmux mark is made from it, so it stays the same across restarts. */
  dataDir?: string;
}

/** A short mark that names one daemon (from its data folder) and stays the same across its restarts: FNV-1a in hex. */
export function daemonMark(dataDir: string): string {
  let h = 0x811c9dc5;
  for (const c of dataDir) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const KEEP = ["HOME", "USER", "LOGNAME", "SHELL", "PATH", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ"];

/** The environment a command starts with: who and where the person is, and nothing of the daemon's own. */
export function commandEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of KEEP) {
    const v = base[k];
    if (typeof v === "string" && v !== "") out[k] = v;
  }
  out["TERM"] = "xterm-256color";
  // an app started from the Dock has a short PATH: tmux and the person's tools from Homebrew live here
  const dirs = (out["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin").split(":");
  for (const extra of ["/opt/homebrew/bin", "/usr/local/bin"])
    if (!dirs.includes(extra) && fs.existsSync(extra)) dirs.push(extra);
  out["PATH"] = dirs.join(":");
  return out;
}

/** One program run to its end, keeping the last `tail` bytes of each stream; stopped after `timeoutMs`. */
function runLong(
  argv: readonly string[],
  x: { stdin?: string; timeoutMs?: number; tail?: number },
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const [file, ...args] = argv;
    const keep = x.tail ?? 16 * 1024 * 1024;
    const child = spawn(file ?? "sh", args, { env: { ...env }, cwd, stdio: ["pipe", "pipe", "pipe"] });
    const tailOf = (stream: NodeJS.ReadableStream): (() => string) => {
      let parts: Buffer[] = [];
      let size = 0;
      stream.on("data", (d: Buffer) => {
        parts.push(d);
        size += d.length;
        while (parts.length > 1 && size - parts[0]!.length >= keep) size -= parts.shift()!.length;
      });
      return () => {
        const all = Buffer.concat(parts);
        parts = [];
        return all.subarray(Math.max(0, all.length - keep)).toString("utf8");
      };
    };
    const out = tailOf(child.stdout);
    const err = tailOf(child.stderr);
    const timer = x.timeoutMs === undefined ? null : realClock.setTimer(x.timeoutMs, () => child.kill("SIGKILL"));
    child.on("error", (e) => {
      timer?.cancel();
      resolve({ code: 127, stdout: "", stderr: `${file}: ${e.message}` });
    });
    // "close" waits for every holder of the output, and a program the command left running in a session of its own holds it
    // for as long as it lives. So once the command itself has ended (also by the limit or a stop), the output gets a moment
    let drain: { cancel(): void } | null = null;
    child.on("exit", () => {
      drain = realClock.setTimer(1000, () => {
        child.stdout.destroy();
        child.stderr.destroy();
      });
    });
    child.on("close", (code, signal) => {
      drain?.cancel();
      timer?.cancel();
      resolve({ code: code ?? (signal ? 130 : 127), stdout: out(), stderr: err() });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(x.stdin ?? "");
  });
}

/** The shell and the arguments that run one line in it: a login shell, so the person's PATH (Homebrew and the like) is there even when the app was started from the Dock. */
export function shellArgv(env: Readonly<Record<string, string>>, command: string): [string, string[]] {
  const sh =
    env["SHELL"] && path.isAbsolute(env["SHELL"]) ? env["SHELL"] : fs.existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/sh";
  const login = /\/(zsh|bash)$/.test(sh);
  return [sh, [...(login ? ["-l"] : []), "-c", command]];
}

/** Run one command line on this computer, in its own process group so a stop reaches what it started. What the local terminal and a Space over the device link both use. */
export function machineShell(env: Readonly<Record<string, string>>): TerminalHostSeamShape["shell"] {
  return (a) =>
    new Promise((resolve) => {
      if (!fs.existsSync(a.cwd)) {
        a.onData(`cd: no such folder: ${a.cwd}\n`);
        resolve({ exitCode: 1 });
        return;
      }
      const full = { ...env, ...a.env };
      // a command a person said yes to reads no start-up file
      const [sh, args] = a.clean
        ? (["/bin/bash", ["--noprofile", "--norc", "-p", "-c", a.command]] as const)
        : shellArgv(full, a.command);
      const child = spawn(sh, args, {
        cwd: a.cwd,
        env: a.clean ? { ...full, HOME: "/nonexistent" } : full,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      // false: the group has ended already
      const signalGroup = (pid: number, s: NodeJS.Signals): boolean => {
        try {
          process.kill(-pid, s);
          return true;
        } catch {
          return false;
        }
      };
      const stop = (): void => {
        const pid = child.pid;
        if (pid !== undefined && signalGroup(pid, "SIGINT")) setTimeout(() => signalGroup(pid, "SIGKILL"), 2000).unref();
      };
      if (a.signal.aborted) stop();
      else a.signal.addEventListener("abort", stop, { once: true });
      child.stdout.setEncoding("utf8").on("data", (t: string) => a.onData(t));
      child.stderr.setEncoding("utf8").on("data", (t: string) => a.onData(t));
      child.on("error", (e) => {
        a.onData(`${e.message}\n`);
        resolve({ exitCode: 127 });
      });
      child.on("close", (code, signal) => {
        a.signal.removeEventListener("abort", stop);
        resolve({ exitCode: code ?? (signal ? 130 : null) });
      });
    });
}

export function createTerminalHostSeam(d: TerminalHostDeps): TerminalHostSeamShape {
  const env = commandEnv(d.env ?? process.env);
  const home = d.home ?? env["HOME"] ?? os.homedir();
  const device = d.roles.includes("device");
  const workspaces: WorkspacesConfig | undefined = d.workspaces
    ? {
        ...d.workspaces,
        image: d.workspaces.image ?? (process.env["VYRE_WORKSPACE_IMAGE"] || "vyre/agent-workspace:1"),
      }
    : undefined;
  return {
    ...(workspaces ? { workspaces } : {}),
    ...(d.values ? { values: d.values } : {}),
    ...(d.putBytes ? { putBytes: d.putBytes } : {}),
    ...(d.dataDir ? { mark: daemonMark(d.dataDir) } : {}),
    exec(argv, x) {
      // a whole command (a yes, modules/terminal/yes-run.ts) has its own time, and may print far more than a question to tmux does
      if (x?.timeoutMs !== undefined || x?.tail !== undefined) return runLong(argv, x, env, home);
      return new Promise((resolve) => {
        const [file, ...args] = argv;
        const child = execFile(
          file ?? "tmux",
          args,
          { env, cwd: home, maxBuffer: 16 * 1024 * 1024, timeout: 30_000 },
          (err, stdout, stderr) => {
            const code = err
              ? typeof (err as { code?: unknown }).code === "number"
                ? Number((err as { code: number }).code)
                : 127
              : 0;
            resolve({
              code,
              stdout: String(stdout ?? ""),
              stderr: String(stderr ?? "") || (err && code === 127 ? `${file}: ${err.message}` : ""),
            });
          },
        );
        child.stdin?.on("error", () => undefined);
        child.stdin?.end(x?.stdin ?? "");
      });
    },
    control(session, onLine) {
      const child = spawn("tmux", ["-C", "attach", "-t", session], {
        env,
        cwd: home,
        stdio: ["pipe", "pipe", "ignore"],
      });
      child.on("error", () => undefined);
      readline.createInterface({ input: child.stdout }).on("line", onLine);
      return () => {
        try {
          child.stdin.end();
          child.kill();
        } catch {
          /* already gone */
        }
      };
    },
    shell: machineShell(env),
    home,
    ...((): { tmuxPath?: string } => {
      const t = (env["PATH"] ?? "")
        .split(":")
        .filter((d) => path.isAbsolute(d))
        .map((d) => path.join(d, "tmux"))
        .find((f) => {
          try {
            fs.accessSync(f, fs.constants.X_OK);
            return true;
          } catch {
            return false;
          }
        });
      return t ? { tmuxPath: t } : {};
    })(),
    runsHere: (t) => t.host === "device" && device,
    ...(d.look ? { look: d.look } : {}),
    ...(d.hostOf ? { hostOf: d.hostOf } : {}),
    ...(d.links && !device
      ? {
          remote: (deviceId: string, person: string) => {
            // only the computer the Space registered as this person's: a colleague's, a removed one or an unknown one is not reached at all
            if (d.links!.personOf(deviceId) !== person) return null;
            const of = () => d.links!.devices().find((l) => l.deviceId === deviceId && l.home !== undefined);
            const now = of();
            if (!now) return null;
            return {
              home: now.home!,
              run: async (a: Parameters<ShellRun>[0]) => {
                const link = of();
                if (!link) {
                  a.onData("That computer is not connected: it is off, asleep or Vyre is closed on it.\n");
                  return { exitCode: 1 };
                }
                try {
                  return await d.links!.shell(link.nodeId, { ...a, person });
                } catch (e) {
                  a.onData(`${e instanceof Error ? e.message : "The command could not be run on that computer."}\n`);
                  return { exitCode: 1 };
                }
              },
            };
          },
        }
      : {}),
    ownsDevice: (person, deviceId) => {
      if (!device) {
        // on a server, a computer the Space registered is its person's own; one it does not know is nobody's, and remote() below reaches none such
        const whose = deviceId === undefined ? null : (d.links?.personOf(deviceId) ?? null);
        return whose === null ? "server" : whose === person ? "yes" : "no";
      }
      const owner = d.deviceOwner();
      return owner === null ? "unknown" : owner === person ? "yes" : "no";
    },
    async place(a) {
      const decided =
        a.threadId === undefined
          ? null
          : ((await d
              .readAs(a.person, "engine.placement.decide", {
                threadId: a.threadId,
                agentId: a.agentId,
                kind: "message",
              })
              .catch(() => null)) as { placement?: string; reason?: string; nodeId?: string; deviceId?: string } | null);
      const agent = (await d.readAs(a.person, "agents.get", { agentId: a.agentId }).catch(() => null)) as {
        agent?: { hasComputer?: boolean };
      } | null;
      // A turn the Space runs itself (no pin to a server, not the agent's computer) runs on this machine; when this daemon is the person's computer that is their computer.
      const runsOn: TurnPlaceShape["runsOn"] =
        decided?.reason === "agent_computer"
          ? "agent_computer"
          : decided?.nodeId
            ? "server"
            : decided?.placement === "device" || device
              ? "device"
              : "space";
      // a server reaches the person's linked computers; a person's own daemon is the computer itself
      const computers =
        !device && d.links
          ? d.links
              .devices(a.person)
              .filter((l) => l.home !== undefined)
              .map((l) => ({ deviceId: l.deviceId, name: l.name ?? "computer" }))
          : undefined;
      const deviceId =
        runsOn !== "device"
          ? undefined
          : device
            ? d.computerOf(a.person)
            : computers?.find((c) => c.deviceId === decided?.deviceId)?.deviceId;
      return {
        ...(computers ? { computers } : {}),
        team: d.team,
        agentComputer: agent?.agent?.hasComputer === true,
        runsOn,
        ...(deviceId === undefined ? {} : { deviceId }),
      };
    },
  };
}
