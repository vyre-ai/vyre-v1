// CLI engine drivers (ARCH 6.6, spec 4.14, 4.17): Claude Code, Codex and Grok Build run headless inside the person's sandbox and reach Vyre through one loopback MCP endpoint per session.
// The shapes here are engine neutral; each engine file maps its own command line and event stream to them. Nothing in this folder holds a key or a login: the sandbox puts the login
// where the CLI reads it (sandbox/src/creds.ts) and the session token travels in the environment, never in a command line or a file.
import type { ChatMode, Effort, SessionSpec } from "../../turn-engine/types.ts";
import type { ModelInfo } from "../api/types.ts";

export type CliId = "claude_code" | "codex" | "grok";
export const CLI_IDS: readonly CliId[] = ["claude_code", "codex", "grok"];

/** The environment variable that carries the MCP session token into the CLI process. The command line names it; it never holds the value. */
export const TOKEN_ENV = "VYRE_MCP_TOKEN";

/** One process to start. `env` is everything the process sees besides what the launcher itself adds (PATH and the like); the host's environment is never passed through. */
export interface LaunchSpec {
  argv: readonly string[];
  cwd?: string;
  /**
   * The person's own folder the program starts in, when its chat works in one. `cwd` stays Vyre's own folder: it says whose turn this is and holds Vyre's files, and it is the only one Vyre ever
   * removes. The launcher takes `at` only inside a folder the person added on this computer.
   */
  at?: string;
  env: Readonly<Record<string, string>>;
  /** Which sign-in those files are: the same across renewals, new when the person signs in again (modules/engine/credential-files.ts). */
  signinNo?: string;
  /**
   * A sign-in kept in files (VYRE_CRED_FILES): the launcher that placed them calls this when the process has ended, with the files as the CLI left them (null for one that is gone), when they differ
   * from what was filled. The fill launcher sets it, the one place that knows the Vault item; the files are removed after it settles. Never sent to another computer.
   */
  signinBack?(files: Readonly<Record<string, string | null>>): Promise<void>;
  /**
   * Keys the process may use without holding them (K4). Each is an environment name, the Vault item it came from, the value and the hosts the item allows. The launcher that runs the process in a sandbox
   * puts a placeholder under `env` in the process's environment and gives the value to the sandbox's egress proxy, which fills it for those hosts only (sandbox/src/egress-secrets.ts). A launcher that cannot
   * do that refuses the start; it never puts the value in the environment. Never sent to another computer.
   */
  edge?: readonly EdgeKey[];
}

export interface EdgeKey {
  env: string;
  itemId: string;
  value: string;
  hosts: readonly string[];
  paths?: readonly string[];
  methods?: readonly string[];
  places?: readonly string[];
  /** The Vault handle the value came from. */
  ref?: string;
}

export interface CliExit {
  code: number | null;
  signal: string | null;
}

export interface CliProcess {
  readonly pid: number | undefined;
  readonly stdout: AsyncIterable<Uint8Array | string>;
  write(data: string): Promise<void>;
  endInput(): void;
  /** Settles once the process has ended and its output is drained. */
  readonly exited: Promise<CliExit>;
  /** The last bytes the process wrote to stderr, for an error message. */
  stderrTail(): string;
  kill(signal?: "SIGTERM" | "SIGKILL"): void;
}

/** Starts a process where the sandbox says (a Seatbelt or bwrap wrapper locally; `docker exec` attach on the Space host). Wired by the host; tests wire a local one. */
export interface Launcher {
  spawn(spec: LaunchSpec): Promise<CliProcess>;
}

/** Where the CLI reaches Vyre: the loopback MCP server's address and this session's token. */
export interface McpEndpoint {
  url: string;
  token: string;
  /** Inside a sandbox the loopback port is out of reach: the engine runs this command as its MCP server (a stdio shim that talks to the session's socket). `url` is then unused. */
  stdio?: { command: string; args: readonly string[] };
}

/**
 * Plugins installed on the agent, written into the CLI's own configuration inside its sandbox work folder (ruling 6): the plugin folders (Claude Code reads commands, skills and agents from them), and
 * the plugin MCP servers as stdio commands. A value that is a secret is never here: the environment variable the CLI expands is named, and the host fills it from the Vault at launch.
 */
export interface NativePlugins {
  dirs: readonly string[];
  mcpServers: Readonly<
    Record<string, { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }>
  >;
  /** Environment variable name to the Vault handle whose value goes there (the existing fill). */
  secrets: Readonly<Record<string, string>>;
  /** Handles among those that are a plugin's own key, typed by its person. */
  appHandles?: readonly string[];
}

export interface CommandOptions {
  plugins?: NativePlugins;
  model: string | null;
  /** The engine's own session id to continue, from a checkpoint. */
  resume: string | null;
  mcpUrl: string;
  /** Set when the engine reaches Vyre through a stdio shim (sandbox socket) instead of the URL. */
  mcpStdio?: { command: string; args: readonly string[] };
  planMode: boolean;
  /** The chat's mode. Absent: the older behaviour, where planMode alone decides. */
  mode?: ChatMode;
  /** The agent's effort in this chat. Absent: the engine's own default. */
  effort?: Effort | null;
  /** The session has no Vyre tools and none of the CLI's own: no MCP server is named and the CLI's tools are off, whatever folder it works in. */
  noTools?: boolean;
  /** `workFolder` is the person's own folder, which may be anything, a download included: nothing in it may configure the program. Its notes are still read. */
  foreign?: boolean;
  /** The CLI's own tools the agent may not use (tools/builtins.ts). */
  builtinsOff?: readonly ("shell" | "read" | "write" | "web_search" | "web_fetch")[];
  /** A granted work folder: the CLI's own file tools come on and it works there. Null on a chat that runs Vyre tools only. */
  workFolder: string | null;
  /** Vyre's guide for this agent (AGENT.md and the rest), for engines that take it as a flag. */
  system: string | null;
  /** The leanest command the engine allows (SessionSpec.lean): `system` replaces the engine's own system prompt, and no tools, MCP, settings, memory files, skills or saved session load. */
  lean?: boolean;
}

/** What a decoder makes of one output line. The driver turns these into DriverEvents. */
export type CliEvent =
  | { type: "session"; id: string }
  | { type: "mcp"; status: "ok" | "failed"; detail?: string; server?: string }
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  /** A tool the CLI ran itself (through MCP or one of its own). Vyre's tools were already run by the MCP server; this only shows the activity. */
  | {
      type: "tool";
      phase: "call";
      id: string;
      name: string;
      /** the subagent call this one belongs to, when a subagent made it */ parent?: string;
      /** `name` is the tool that use_tool ran */ wrapped?: true;
    }
  | {
      type: "tool";
      phase: "result";
      id: string;
      ok: boolean;
      parent?: string;
      /** What a subagent returned to the engine that started it (its call's result), redacted and cut: the words of the answer, for the crew row. Only for the call that starts a subagent. */ result?: string;
      /** The end of what the tool printed, short: a test run says how many passed in its last lines. */ output?: string;
      /** How long the whole answer is, where the program gives it. */ chars?: number;
      /**
       * The result only says the work STARTED (a helper or shell job launched in the background: "Async agent launched successfully."): the call is not finished, its own end comes later as a `task` event.
       * The text of such a result is never passed on. `name` is the tool, `detail` what it touches, when the decoder knew.
       */
      launched?: boolean;
      /** a short hash of the call's input */ mark?: string;
      name?: string;
      detail?: string;
    }
  /**
   * A background task of the engine (a helper it started with run_in_background, a shell job) at a later time than its launch: it started, it is on a step, it ended. `id` is the id of the call that
   * started it when the engine said (else the task's own id); `taskId` is the engine's id for the task. `text` is a plain step line (start and progress) or what it returned (end); `ok` is false when it failed
   * and `stopped` when it was stopped. These come any time, also after the turn that started the task ended.
   */
  | {
      type: "task";
      state: "start" | "progress" | "end";
      id: string;
      taskId: string;
      text?: string;
      ok?: boolean;
      stopped?: boolean;
    }
  /** What a call touches, in safe words (a file name, a search query): only for the live line, never saved. */
  | { type: "tool"; phase: "input"; id: string; detail: string; parent?: string }
  /** What a subagent said, one message of it (redacted, cut): kept for its own record in the Run tree, never in the chat. `id` is the message's. */
  | { type: "tool"; phase: "said"; id: string; parent: string; text: string }
  /** What one message of a subagent used. inputTokens counts cache reads and writes too, as for the main agent. */
  | {
      type: "tool";
      phase: "usage";
      id: string;
      parent: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens?: number;
      model?: string;
    }
  /** inputTokens counts cache reads and writes too. The split, reasoning and the engine's own dollar figure come only when the engine reported them (absent = not reported, never 0 in their place). */
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      model?: string;
      contextTokens?: number;
      /** The model's own window, when the engine said it. */ contextWindow?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      reasoningTokens?: number;
      costUsd?: number;
    }
  /** One request of the main agent, timed: the tokens it wrote and how long that took. */
  | { type: "speed"; tokens: number; ms: number }
  /** What the engine reported about a subscription limit window: how much of it is used (0 to 100) and when it resets (epoch ms), as the engine said it. Never estimated. */
  | { type: "limits"; window: "session" | "week"; pct: number; resetsAt?: number }
  /** The engine took up a user message we wrote (its replay line): from here it is part of the turn it was read in, or the start of the next one. Only engines that replay report it. */
  | { type: "read" }
  /** The engine compacted its own context (Claude Code's compact_boundary): the tokens before and, when it said, after. */
  | { type: "compacted"; before?: number; after?: number }
  | {
      type: "end";
      error?: {
        code?: string;
        message: string;
        /** A limit refusal that said when the account is usable again (epoch ms). */ resetsAt?: number;
      };
    };

export interface CliDecoder {
  /** One decoder per process: it may keep state. A line that is not JSON, or of a shape it does not know, yields nothing. */
  push(line: string): CliEvent[];
  /** What a finished call was given, for the turn's journal only (never an event: it is the person's work and may hold secrets). */
  inputOf?(id: string): unknown;
  /** The process ended: whatever the engine said last about a failure is returned, once, when no `end` was seen. */
  finish(): CliEvent[];
}

export interface CliAdapter {
  readonly id: CliId;
  readonly bin: string;
  /** True when one process serves many turns (messages on stdin); false when each turn is a process that resumes the engine's session. */
  readonly persistent: boolean;
  /** True when a resumed session goes on with the instructions it was started with: changed ones are then also said in the message. */
  readonly resumeKeepsSystem?: boolean;
  /** Said on stdin to every new process before its first message. Claude Code: do not keep the instructions saved in a session, or a changed note never reaches a chat that is picked up again. */
  readonly opening?: string;
  /** True when a message written to stdin during a turn is read at the engine's next step and answered in that same turn, and the engine says when it read it (replay): steering reaches the agent mid-work. */
  readonly steers?: boolean;
  readonly models: readonly ModelInfo[];
  command(o: CommandOptions): string[];
  /** Fixed environment of the engine (switches that stop it reading the person's other tool configs). */
  env(foreign?: boolean): Record<string, string>;
  /** The bytes of one user message on stdin. */
  encode(prompt: string): string;
  /**
   * The message that makes the engine compact its own context, keeping what `keep` names (Claude Code's `/compact <instructions>`). Absent: the engine has no compact a headless run can ask
   * for, and Vyre compacts for it (a fresh session from Vyre's summary).
   */
  compactCommand?(keep: string): string;
  decoder(): CliDecoder;
}

/**
 * What a session leaves behind so the next one continues it: the engine's session id. The host keeps it per chat, agent and person (modules/engine/cli-sessions.ts) and hands it back as `resume`
 * when the chat's next session opens after a restart or an eviction; null clears it (the engine said the session is gone, or the chat was compacted by Vyre).
 */
export interface CliCheckpoint {
  engine: CliId;
  sessionId: string | null;
}

export type { SessionSpec };
