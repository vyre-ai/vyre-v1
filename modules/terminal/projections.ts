// @reads /modules/terminal/migrations/0001_init.sql
// @reads /modules/terminal/migrations/0003_gone.sql
// @reads /modules/terminal/migrations/0004_hold.sql
// @reads /modules/terminal/migrations/0006_people.sql
// @reads /modules/terminal/migrations/0007_use.sql
// @reads /modules/terminal/migrations/0008_cmd_log.sql
// @reads /modules/terminal/migrations/0009_job_loops.sql
// @reads /modules/terminal/migrations/0012_held_nodes.sql
// Durable rows of the terminal module (sessions, commands, rules, attach tickets), the port to the machine a session lives on, the rule matcher and the per-session secret scrubbers.
// Every statement names a terminal_* table, which is all ctx.db lets a module touch. The migration file is the one source of the schema.
import type { ShellRun } from "./impl.ts";
import type { EdgeKey } from "./edge.ts";
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { mintUuid } from "../../lib/ids.ts";
import { createScrubber, MIN_SECRET_LENGTH, runWithVault, variantsOf } from "../../lib/vault-use/index.ts";
import type { ErrorCode, EventName } from "../../packages/contracts/src/types.ts";
import type { AskerPlace } from "./asker.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}

/** The part of the host Ctx these handlers read. A test passes a small object; the host passes the full Ctx. */
export interface TermCtx {
  space: string;
  principal: { kind: "person" | "agent" | "actor" | "service"; id: string };
  actingFor?: string | undefined;
  /** The person who said yes to this call, when it ran from their card. */
  approvedBy?: string | undefined;
  /** The door the call came through ("user", "mcp" ...). */
  origin?: string | undefined;
  /** The agent that wrote this automation step, or filled in its values. */
  byAgent?: string | undefined;
  run?: string | undefined;
  /** The chat the call came from (an agent's tool call names it). */
  thread?: string | undefined;
  trace: { traceId: string; parent?: string | undefined };
  now(): number;
  db: Db;
  emit(
    name: EventName,
    subject: string,
    payload: unknown,
    opts?: { vis?: "space" | "participants" | "owner" | "private" },
  ): unknown;
  /** Another module's capability, as the caller (the chat card of terminal.request). */
  call?(cap: string, input: unknown): Promise<unknown>;
  authorize(
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string | null },
  ): { effect: "allow" | "deny" | "hold" };
  vault?: { fill(handle: string, into: { kind: string; ref: string }): Promise<void> };
  log: { warn(msg: string, attrs?: Record<string, unknown>): void };
}

export function raise(
  ctx: Pick<TermCtx, "trace">,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): never {
  throw fail(code, ctx.trace.traceId, { message, ...(details ? { details } : {}) });
}

/** Who did it: the person an agent acts for, else the caller. */
export const actorOf = (ctx: Pick<TermCtx, "principal" | "actingFor">): string => ctx.actingFor ?? ctx.principal.id;

// ---- the machine a session lives on ----------------------------------------------------------------------------------------------------------------------

export type HostKind = "agent_computer" | "space_server" | "device";
export type TermState = "running" | "idle" | "exited";

export interface Target {
  host: HostKind;
  agentId?: string;
  computerId?: string;
  deviceId?: string;
}

/**
 * What the executor of a host does for a session (ARCH 6.7: local tools execute where the target lives). The agent computer's agentd, the Space server and a person's device daemon each
 * provide one; `createTmuxHost` (impl.ts) is the implementation all three share, over their own way of running `tmux`. The module never spawns a process itself.
 */
/** One thing a person does at a keyboard: type text, press a named key, or paste. */
export type KeyPress = { text: string } | { key: string } | { paste: string };

export interface TerminalHost {
  /** The person's own computer as a place to run something raw on, for a file (device-files.ts): null when this host cannot reach it. */
  machine?(target: Target, person: string): { run: ShellRun; home: string } | null;
  putBytes?(url: string, bytes: Uint8Array): Promise<void>;
  open(a: {
    terminalId: string;
    target: Target;
    /** Whose session this is: a command on their linked computer is sent as theirs. */
    person?: string;
    name: string;
    cwd?: string;
    cols: number;
    rows: number;
    folders: readonly string[];
    /** The folder, shell environment and tmux server of a person who uses a shared agent's workspace without owning it (asker.ts); absent: the agent's home as it is. */
    place?: AskerPlace;
  }): Promise<{ cwd: string; title?: string }>;
  /** `justAsked`: the person typed this, or asked for it just now (lib/owner-asked.ts). Left out means no. */
  input(terminalId: string, data: string, justAsked?: boolean): Promise<void>;
  /** Where the shell is now, so a person's yes is for that folder; a host that cannot tell leaves it out. */
  folder?(terminalId: string): Promise<string | undefined>;
  interrupt(terminalId: string): Promise<void>;
  resize(terminalId: string, cols: number, rows: number): Promise<void>;
  read(terminalId: string, o: { lines: number; since?: number }): Promise<{ text: string; next: number }>;
  /** Run to completion in the session. Rejects with `code: "timeout"` when the command does not finish in time (the host sends Ctrl-C). */
  /** `signal`: the turn that started the command was stopped: the command is interrupted and the run answers at once (release gate, 12 Nov). */
  run(
    terminalId: string,
    o: {
      command: string;
      cwd?: string;
      /** A command a person said yes to: not typed into a terminal; a shell of its own that reads no file first. */
      clean?: boolean;
      env: Readonly<Record<string, string>>;
      /** Keys this command may use without holding them: the host gives it placeholders and a proxy for the length of the command (edge.ts). Never in `env`. */
      edge?: readonly EdgeKey[];
      /** The command runs in this agent's own workspace: open a one-command DevTools doorway to its own Space browser (agentcdp.ts). Never a person's own Chrome. */
      browserDoor?: true;
      /** The chat this command is for: what the money it costs is recorded under. */
      threadId?: string;
      /** The person the command is for: whose key the proxy asks the Vault for again when it watches a run. */
      asker?: string;
      /** The person asked for this just now (their own computer only). */
      justAsked?: boolean;
      timeoutMs: number;
      signal?: AbortSignal;
    },
  ): Promise<{ exitCode: number | null; output: string; truncated: boolean; durationMs: number; full?: string }>;
  /** Can a command in this session be given keys at the network edge (edge.ts)? Absent or false: no, and a value is filled into its environment only for a command a person allowed. */
  canEdge?(terminalId: string): Promise<boolean>;
  status(
    terminalIds: readonly string[],
  ): Promise<Array<{ terminalId: string; state: TermState; lastLine?: string; exitCode: number | null }>>;
  /**
   * What the session's screen shows now, with its colours (tmux's own capture, escape sequences kept), the cursor, how much history there is, and whether the program is reading a hidden prompt (the pty's echo is off:
   * a password, a passphrase). What is typed there is never printed, so no screen, log or viewer ever has it. A host without tmux does not have this.
   */
  capture?(
    terminalId: string,
    o: { lines: number },
  ): Promise<{
    text: string;
    cols: number;
    rows: number;
    cursor: { x: number; y: number } | null;
    history: number;
    hidden: boolean;
  }>;
  /** Keys as a person presses them: text typed, a named key (Enter, Tab, Up, C-c ...), or a paste as one write. Raw through tmux send-keys, so a program that wants a real keyboard gets one. */
  keys?(terminalId: string, keys: readonly KeyPress[]): Promise<void>;
  /** Live frames: what the session prints, as it prints it (tmux control mode). Returns the function that stops it. */
  stream?(terminalId: string, onFrame: (text: string) => void): () => void;
  close(terminalId: string): Promise<void>;
  health(): Promise<{ ok: boolean; detail?: string; sessions: number }>;
  /**
   * What Vyre knows of a session, told to the host before it is used: where it lives, its size and folder. A host that forgot it (the daemon restarted, the workspace slept, tmux was lost) finds it
   * again from this and makes it again, empty, on its next use, so a session row never points at nothing. Never wakes a workspace by itself.
   */
  adopt?(a: AdoptArgs): void | Promise<void>;
}

export interface AdoptArgs {
  terminalId: string;
  target: Target;
  person?: string;
  cols: number;
  rows: number;
  cwd?: string;
  /** As in `open`: the session is made again in the same place after a sleep or a restart. */
  place?: AskerPlace;
}

// Two ways a host gets here: the daemon hands over this machine's own (setTerminalHost in impl.ts), and a test binds a stand-in. A stand-in bound in the process wins, so a test that boots a daemon
// still runs against its own machine.
let hostPort: TerminalHost | null = null;
let machinePort: TerminalHost | null = null;
export function bindHost(h: TerminalHost | null): void {
  hostPort = h;
}
export function bindMachineHost(h: TerminalHost | null): void {
  machinePort = h;
}
export const boundHost = (): TerminalHost | null => hostPort ?? machinePort;
export function hostOf(ctx: Pick<TermCtx, "trace">): TerminalHost {
  const h = boundHost();
  if (!h) raise(ctx, "provider.unavailable", "Terminals are not running on this host.");
  return h;
}

// ---- where an agent's command runs ---------------------------------------------------------------------------------------------------------------------

/**
 * Where a person's turn runs, for an agent's terminal_run that names no terminal and no host (owner, 31 Oct: a chat runs on this computer or on a server of the Space). The daemon reads it as the person:
 * engine.placement.decide, whether the agent has a computer, and which of the person's computers this Space can open a terminal on. Null when it cannot be read.
 */
export interface TurnPlace {
  team: boolean;
  /** The agent has a computer of its own in this Space. */
  agentComputer: boolean;
  /** The person's computer, the agent's own computer, one of the person's added servers, or the Space server. */
  runsOn: "device" | "agent_computer" | "server" | "space";
  /** The person's computer the turn runs on, when this Space can open a terminal on it. */
  deviceId?: string;
  /** The person's own computers this Space reaches over their link, by the names they have. */
  computers?: ReadonlyArray<{ deviceId: string; name: string }>;
}
export type PlaceOf = (a: {
  space: string;
  threadId?: string;
  agentId: string;
  person: string;
}) => Promise<TurnPlace | null>;

let placePort: PlaceOf | null = null;
let machinePlace: PlaceOf | null = null;
export function bindPlace(f: PlaceOf | null): void {
  placePort = f;
}
export function bindMachinePlace(f: PlaceOf | null): void {
  machinePlace = f;
}
export const boundPlace = (): PlaceOf | null => placePort ?? machinePlace;

/** Is the computer this daemon runs on this person's own? For the lock on it (device-lock.ts). "server": it is nobody's own computer. "unknown": it is somebody's, and nobody can say whose. */
export type OwnsDevice = (person: string, deviceId?: string) => "yes" | "no" | "unknown" | "server";
let deviceOwner: OwnsDevice | null = null;
export function bindDeviceOwner(f: OwnsDevice | null): void {
  deviceOwner = f;
}
export const ownsDevice: OwnsDevice = (person, deviceId) => deviceOwner?.(person, deviceId) ?? "server";

/**
 * Whether this host has agent workspaces (a container runtime and the workspace image path): an agent's terminal then goes to its workspace, from wherever its turn runs (owner, 6 Nov). The daemon
 * binds it when it hands over a workspace config (setTerminalHost); a test binds it directly. Unbound: no workspaces, and an agent's commands go where the turn runs, as before.
 */
let workspacesProbe: ((agentId: string) => Promise<boolean>) | null = null;
export function bindWorkspaces(on: boolean | ((agentId: string) => Promise<boolean>)): void {
  workspacesProbe = typeof on === "function" ? on : on ? () => Promise.resolve(true) : null;
}
/** Are workspaces configured on this host at all (a machine may still be missing for one agent: workspacesFor says). */
export const workspacesReady = (): boolean => workspacesProbe !== null;
/** Is there a machine this agent's workspace can live on now: the Space's own runtime, or a server that joined. When not, its commands go where its turn runs, as before. */
export async function workspacesFor(agentId: string): Promise<boolean> {
  try {
    return workspacesProbe !== null && (await workspacesProbe(agentId));
  } catch {
    return false;
  }
}

/** What an agent's workspace is doing now (the fleet's status), for the Terminal tab; null when this host has none. */
export type WorkspaceStatusOf = (agentId: string) => Promise<{
  state: "running" | "asleep" | "waiting" | "none";
  line?: string;
  host?: "space" | "server";
  nodeId?: string;
  projects?: string[];
}>;
let statusPort: WorkspaceStatusOf | null = null;
export function bindWorkspaceStatus(f: WorkspaceStatusOf | null): void {
  statusPort = f;
}
export const boundWorkspaceStatus = (): WorkspaceStatusOf | null => statusPort;

/** The background jobs of an agent's workspace (the fleet's); null where this host has no workspaces. */
export interface WorkspaceJobs {
  list(agentId: string): Promise<import("./workspace.ts").JobRow[]>;
  start(agentId: string, spec: import("./workspace.ts").JobSpec): Promise<import("./workspace.ts").JobRow>;
  stop(agentId: string, jobId: string): Promise<import("./workspace.ts").JobRow | null>;
  ports?(agentId: string): Promise<import("./ports.ts").OpenPort[]>;
}
let jobsPort: WorkspaceJobs | null = null;
export function bindWorkspaceJobs(f: WorkspaceJobs | null): void {
  jobsPort = f;
}
export const boundWorkspaceJobs = (): WorkspaceJobs | null => jobsPort;

/** Makes the shared folder of a chat on an agent's computer and opens it to the person whose turn it is (asker.ts chatFolderCommand); null where this host has no workspaces. */
export type ChatFolderOf = (agentId: string, thread: string, place: AskerPlace | undefined) => Promise<void>;
let chatPort: ChatFolderOf | null = null;
export function bindChatFolder(f: ChatFolderOf | null): void {
  chatPort = f;
}
export const boundChatFolder = (): ChatFolderOf | null => chatPort;

/** What the owner of an agent is to be told once about its computer (an old folder moved aside at an update): taken, so it is said once. */
export type NotesOf = (agentId: string) => string[];
let notesPort: NotesOf | null = null;
export function bindNotes(f: NotesOf | null): void {
  notesPort = f;
}
export const boundNotes = (): NotesOf | null => notesPort;

/** Opens to a person, again, what of the agent's home reaches them now (their projects at their role, the Files folder when Files shows it): asker.ts grantCommand. Throws a sentence when it could not. */
export type PlaceGrantOf = (agentId: string, place: AskerPlace) => Promise<void>;
let grantPort: PlaceGrantOf | null = null;
export function bindPlaceGrant(f: PlaceGrantOf | null): void {
  grantPort = f;
}
export const boundPlaceGrant = (): PlaceGrantOf | null => grantPort;

/** Is this a Team Space? Agent computers need one (spec 2.7). The host binds the answer; unbound means team. */
let teamSpace: (space: string) => boolean = () => true;
export function bindTeam(f: ((space: string) => boolean) | null): void {
  teamSpace = f ?? (() => true);
}
export const isTeam = (space: string): boolean => teamSpace(space);

// ---- schema -------------------------------------------------------------------------------------------------------------------------------------------------

const SCHEMA = readFileSync(new URL("./migrations/0001_init.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const TABS_SCHEMA = readFileSync(new URL("./migrations/0002_tabs.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const CLEANUP_SCHEMA = readFileSync(new URL("./migrations/0011_idle_cleanup.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter(Boolean);
const GONE_SCHEMA = readFileSync(new URL("./migrations/0003_gone.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const HOLD_SCHEMA = readFileSync(new URL("./migrations/0004_hold.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const LEASE_SCHEMA = readFileSync(new URL("./migrations/0005_keys.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const PEOPLE_SCHEMA = readFileSync(new URL("./migrations/0006_people.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const USE_SCHEMA = readFileSync(new URL("./migrations/0007_use.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const CMDLOG_SCHEMA = readFileSync(new URL("./migrations/0008_cmd_log.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const STAMPS_SCHEMA = readFileSync(new URL("./migrations/0010_rule_stamps.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const JOBLOOP_SCHEMA = readFileSync(new URL("./migrations/0009_job_loops.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const HELD_SCHEMA = readFileSync(new URL("./migrations/0012_held_nodes.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((x) => x.trim())
  .filter((x) => x.length > 0);
const ready = new WeakSet<object>();

export function ensure(db: Db): void {
  if (ready.has(db)) return;
  try {
    db.all("SELECT ticket_hash FROM terminal_tickets WHERE terminal_id = ?", "probe");
  } catch {
    for (const stmt of SCHEMA) db.run(stmt);
  }
  // a Space made before the day an Allow rule lasts has no time on each entry
  try {
    db.all("SELECT allow_at FROM terminal_rules WHERE person_id = ?", "probe");
  } catch {
    for (const stmt of STAMPS_SCHEMA) db.run(stmt);
  }
  // and before the servers that may hold an agent's files were kept
  try {
    db.all("SELECT node_id FROM terminal_node_held WHERE node_id = ?", "probe");
  } catch {
    for (const stmt of HELD_SCHEMA) db.run(stmt);
  }
  // a Space made before background jobs has no table of crash loops
  try {
    db.all("SELECT job_id FROM terminal_job_loops WHERE agent_id = ?", "probe");
  } catch {
    for (const stmt of JOBLOOP_SCHEMA) db.run(stmt);
  }
  // a Space made before tabs has the first schema only
  try {
    db.all("SELECT terminal_id FROM terminal_tabs WHERE terminal_id = ?", "probe");
  } catch {
    for (const stmt of TABS_SCHEMA) db.run(stmt);
  }
  // and before the Trash clock for workspace volumes
  try {
    db.all("SELECT agent_id FROM terminal_workspace_gone WHERE agent_id = ?", "probe");
  } catch {
    for (const stmt of GONE_SCHEMA) db.run(stmt);
  }
  // and before a person could take the keyboard
  try {
    db.all("SELECT terminal_id FROM terminal_hold WHERE terminal_id = ?", "probe");
  } catch {
    for (const stmt of HOLD_SCHEMA) db.run(stmt);
  }
  // and before a take-over was a numbered lease
  try {
    db.all("SELECT terminal_id FROM terminal_lease WHERE terminal_id = ?", "probe");
  } catch {
    for (const stmt of LEASE_SCHEMA) db.run(stmt);
  }
  // and before the Unix users of the people who use a shared agent
  try {
    db.all("SELECT person FROM terminal_people WHERE person = ?", "probe");
  } catch {
    for (const stmt of PEOPLE_SCHEMA) db.run(stmt);
  }
  // and before a person's loss of an agent was kept
  try {
    db.all("SELECT person FROM terminal_use_lost WHERE person = ?", "probe");
  } catch {
    for (const stmt of USE_SCHEMA) db.run(stmt);
  }
  // and before the retained output of commands
  try {
    db.all("SELECT seq FROM terminal_cmd_log WHERE seq = ?", -1);
  } catch {
    for (const stmt of CMDLOG_SCHEMA) db.run(stmt);
  }
  // and before agent tabs were cleaned up: each statement may run again
  for (const stmt of CLEANUP_SCHEMA) db.run(stmt);
  ready.add(db);
}

/** The first and last Unix user id given to a person (the workspace image has a user for each: images/agent-workspace/Dockerfile). */
export const PEOPLE_UID_FIRST = 20000;
export const PEOPLE_UID_LAST = 20999;

/** The Unix user id of a person in this Space, made on first use and the same afterwards. Null when all are taken (the Space has more people on shared agents than the image has users). */
export function uidOf(db: Db, person: string, now: number): number | null {
  ensure(db);
  const have = db.all("SELECT uid FROM terminal_people WHERE person = ?", person)[0] as { uid?: unknown } | undefined;
  if (have && typeof have.uid === "number") return have.uid;
  const used = new Set<number>([
    ...(db.all("SELECT uid FROM terminal_people") as Array<{ uid: number }>).map((r) => r.uid),
    ...(db.all("SELECT uid FROM terminal_uid_burned") as Array<{ uid: number }>).map((r) => r.uid),
  ]);
  for (let uid = PEOPLE_UID_FIRST; uid <= PEOPLE_UID_LAST; uid++) {
    if (used.has(uid)) continue;
    db.run("INSERT INTO terminal_people (person, uid, created_at) VALUES (?, ?, ?)", person, uid, now);
    return uid;
  }
  return null;
}

/** A uid whose folder someone else made first: never used again; the person gets the next. */
export function burnUid(db: Db, person: string, uid: number): void {
  ensure(db);
  db.run("DELETE FROM terminal_people WHERE person = ? AND uid = ?", person, uid);
  db.run("INSERT INTO terminal_uid_burned (uid) VALUES (?) ON CONFLICT (uid) DO NOTHING", uid);
}

export const mintId = (prefix: string, now: number = Date.now()): string =>
  `${prefix}_${mintUuid(now).replaceAll("-", "")}`;
const hex = (n: number): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
export const ticketSecret = (): string => `trt_${hex(24)}`;
export async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- rows -------------------------------------------------------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const s = (v: unknown): string => String(v);
const opt = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));

/** Whose tab a session is: the agent itself, a helper it started (by name), or a person who opened it. */
export interface TabBy {
  kind: "agent" | "helper" | "person";
  name?: string;
}

export interface SessionRow {
  by?: TabBy;
  actor?: string;
  terminalId: string;
  name: string;
  named: boolean;
  host: HostKind;
  hostTitle: string;
  agentId?: string;
  computerId?: string;
  deviceId?: string;
  cwd: string;
  state: TermState;
  exitCode: number | null;
  cols: number;
  rows: number;
  owner: string;
  folderId?: string;
  runId?: string;
  createdAt: number;
  lastActiveAt: number;
  closedAt?: number;
  /** The person at the keyboard now (terminal_hold), when one is. */
  heldBy?: string;
  heldSeen?: number;
  threadId?: string;
}

export function sessionOf(r: Row): SessionRow {
  const out: SessionRow = {
    terminalId: s(r["terminal_id"]),
    name: s(r["name"]),
    named: Number(r["named"]) === 1,
    host: s(r["host"]) as HostKind,
    hostTitle: s(r["host_title"]),
    cwd: s(r["cwd"]),
    state: s(r["state"]) as TermState,
    exitCode: r["exit_code"] === null || r["exit_code"] === undefined ? null : Number(r["exit_code"]),
    cols: Number(r["cols"]),
    rows: Number(r["rows"]),
    owner: s(r["owner"]),
    createdAt: Number(r["created_at"]),
    lastActiveAt: Number(r["last_active_at"]),
  };
  const tk = opt(r["tab_kind"]);
  if (tk === "agent" || tk === "helper" || tk === "person") {
    const tn = opt(r["tab_name"]);
    out.by = { kind: tk, ...(tn === undefined ? {} : { name: tn }) };
  }
  const ta = opt(r["tab_actor"]);
  if (ta !== undefined) out.actor = ta;
  const a = opt(r["agent_id"]);
  if (a !== undefined) out.agentId = a;
  const c = opt(r["computer_id"]);
  if (c !== undefined) out.computerId = c;
  const d = opt(r["device_id"]);
  if (d !== undefined) out.deviceId = d;
  const f = opt(r["folder_id"]);
  if (f !== undefined) out.folderId = f;
  const u = opt(r["run_id"]);
  if (u !== undefined) out.runId = u;
  if (r["closed_at"] !== null && r["closed_at"] !== undefined) out.closedAt = Number(r["closed_at"]);
  const th = opt(r["tab_thread"]);
  if (th !== undefined) out.threadId = th;
  const h = opt(r["hold_person"]);
  if (h !== undefined && takeOverOn()) {
    out.heldBy = h;
    out.heldSeen = Number(r["hold_seen"]);
  }
  return out;
}

export function sessionBy(db: Db, terminalId: string): SessionRow | null {
  const r = (db.all(`${SESSION_SELECT} WHERE s.terminal_id = ?`, terminalId) as Row[])[0];
  return r ? sessionOf(r) : null;
}

/** A session with its tab: who made it. */
export const SESSION_SELECT =
  "SELECT s.*, t.kind AS tab_kind, t.name AS tab_name, t.actor AS tab_actor, h.person_id AS hold_person, h.seen AS hold_seen, t.thread_id AS tab_thread FROM terminal_sessions s LEFT JOIN terminal_tabs t ON t.terminal_id = s.terminal_id LEFT JOIN terminal_hold h ON h.terminal_id = s.terminal_id";

export function insertTab(db: Db, terminalId: string, by: TabBy, actor: string, threadId?: string): void {
  db.run(
    "INSERT OR REPLACE INTO terminal_tabs (terminal_id, kind, name, actor, thread_id) VALUES (?, ?, ?, ?, ?)",
    terminalId,
    by.kind,
    by.name ?? null,
    actor,
    threadId ?? null,
  );
}

export function insertSession(db: Db, x: SessionRow): void {
  db.run(
    `INSERT INTO terminal_sessions (terminal_id, name, named, host, host_title, agent_id, computer_id, device_id, cwd, state, exit_code, cols, rows, owner, folder_id, run_id, created_at, last_active_at, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    x.terminalId,
    x.name,
    x.named ? 1 : 0,
    x.host,
    x.hostTitle,
    x.agentId ?? null,
    x.computerId ?? null,
    x.deviceId ?? null,
    x.cwd,
    x.state,
    x.exitCode,
    x.cols,
    x.rows,
    x.owner,
    x.folderId ?? null,
    x.runId ?? null,
    x.createdAt,
    x.lastActiveAt,
  );
}

export const touch = (db: Db, terminalId: string, at: number): void => {
  db.run("UPDATE terminal_sessions SET last_active_at = ? WHERE terminal_id = ?", at, terminalId);
};

export interface CommandRow {
  command: string;
  exitCode: number | null;
  startedAt: number;
  durationMs?: number;
}

export function commandsOf(db: Db, terminalId: string, limit = 50): CommandRow[] {
  const rows = db.all(
    "SELECT * FROM (SELECT * FROM terminal_commands WHERE terminal_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq ASC",
    terminalId,
    limit,
  ) as Row[];
  return rows.map((r) => ({
    command: s(r["command"]),
    exitCode: r["exit_code"] === null || r["exit_code"] === undefined ? null : Number(r["exit_code"]),
    startedAt: Number(r["started_at"]),
    ...(r["duration_ms"] === null || r["duration_ms"] === undefined ? {} : { durationMs: Number(r["duration_ms"]) }),
  }));
}

// ---- rules ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface Rules {
  allow: string[];
  ask: string[];
  deny: string[];
  folders: string[];
}
export const EMPTY_RULES: Readonly<Rules> = Object.freeze({ allow: [], ask: [], deny: [], folders: [] });
export const MAX_RULES = 200;
export const MAX_RULE_CHARS = 200;

/** When a person made or confirmed each Allow entry (entry to ms), and when they last saved the list (the time of an entry that has none). */
export function rulesStamps(db: Db, personId: string): { updated: number; at: Record<string, number> } {
  const r = (db.all("SELECT updated_at, allow_at FROM terminal_rules WHERE person_id = ?", personId) as Row[])[0];
  if (!r) return { updated: 0, at: {} };
  let at: Record<string, number> = {};
  try {
    const j = JSON.parse(s(r["allow_at"])) as unknown;
    if (j && typeof j === "object")
      at = Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "number")) as Record<string, number>;
  } catch {
    at = {};
  }
  return { updated: Number(r["updated_at"]), at };
}

/** When this person last saved their rules, or null when they never have. */
export function rulesUpdatedAt(db: Db, personId: string): number | null {
  const r = (db.all("SELECT updated_at FROM terminal_rules WHERE person_id = ?", personId) as Row[])[0];
  return r ? Number(r["updated_at"]) : null;
}

export function rulesOf(db: Db, personId: string): Rules {
  const r = (db.all("SELECT * FROM terminal_rules WHERE person_id = ?", personId) as Row[])[0];
  if (!r) return { allow: [], ask: [], deny: [], folders: [] };
  const list = (v: unknown): string[] => {
    try {
      const a = JSON.parse(s(v)) as unknown;
      return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  return { allow: list(r["allow"]), ask: list(r["ask"]), deny: list(r["deny"]), folders: list(r["folders"]) };
}

/** One command, or a pipeline or list of them: each simple command is judged on its own, so `ls && rm -rf /` is not allowed by an `ls` rule. */
export function segmentsOf(command: string): string[] {
  return command
    .split(/&&|\|\||[;|\n&]/)
    .map((x) => x.trim())
    .filter((x) => x !== "");
}

function globToRegExp(glob: string): RegExp {
  return new RegExp(
    `^${glob
      .split("*")
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
    "s",
  );
}

/** An entry matches a command when it is the command, a word-boundary prefix of it ("npm test" matches "npm test --watch"), or a `*` pattern that matches the whole command. */
export function entryMatches(entry: string, command: string): boolean {
  const e = entry.trim();
  const c = command.trim();
  if (e === "" || c === "") return false;
  if (e.includes("*")) return globToRegExp(e).test(c);
  return c === e || c.startsWith(`${e} `);
}

export type Verdict = { verdict: "deny" | "ask" | "allow" | "none"; entry?: string };

/** Deny wins over ask, ask over allow; a command made of several is as strict as its strictest part, and is allowed only when every part is. */
export function judge(rules: Rules, command: string): Verdict {
  const parts = segmentsOf(command);
  if (parts.length === 0) return { verdict: "none" };
  for (const p of parts) {
    const hit = rules.deny.find((e) => entryMatches(e, p));
    if (hit !== undefined) return { verdict: "deny", entry: hit };
  }
  for (const p of parts) {
    const hit = rules.ask.find((e) => entryMatches(e, p));
    if (hit !== undefined) return { verdict: "ask", entry: hit };
  }
  const allowed = parts.every((p) => rules.allow.some((e) => entryMatches(e, p)));
  return allowed ? { verdict: "allow" } : { verdict: "none" };
}

// ---- attach tickets -------------------------------------------------------------------------------------------------------------------------------------

export const TICKET_MS = 60_000;

/** The relay spends a ticket once. Returns who it was issued to and for which session, or null (unknown, spent or expired). */
export async function redeemTicket(
  db: Db,
  ticket: string,
  now: number,
): Promise<{ terminalId: string; personId: string } | null> {
  ensure(db);
  const hash = await sha256(ticket);
  const r = (db.all("SELECT * FROM terminal_tickets WHERE ticket_hash = ?", hash) as Row[])[0];
  if (!r || (r["used_at"] !== null && r["used_at"] !== undefined) || Number(r["expires_at"]) <= now) return null;
  const spent = db.run("UPDATE terminal_tickets SET used_at = ? WHERE ticket_hash = ? AND used_at IS NULL", now, hash);
  return spent.changes === 1 ? { terminalId: s(r["terminal_id"]), personId: s(r["person_id"]) } : null;
}

// ---- Vault values in a command -------------------------------------------------------------------------------------------------------------------------

// The fill-and-scrub machinery is lib/vault-use (ARCH 6.11), the same code the engine uses. The real one is bound from the start, so a daemon that wires nothing still scrubs; a test may bind a stand-in.
// With no value source bound nothing is ever filled, a #Handle stays literal text, and there is nothing to scrub.
export interface Secret {
  handle: string;
  itemId: string;
  value: string;
}
export type Where = "host" | "device" | "computer";
export type Lookup =
  | {
      kind: "value";
      itemId: string;
      value: string;
      spaceOnly: boolean;
      injectIntoDeployments: boolean;
      /** Where a sandbox may send this key (the item's Allowed hosts): a command is given a placeholder and a proxy fills it only for these. */
      allowedHosts?: readonly string[];
      allowedPaths?: readonly string[];
      allowedMethods?: readonly string[];
      allowedPlaces?: readonly string[];
    }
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
    };
export interface ValueSource {
  /** Is `handle` an item the caller may use, and does it allow hosts a sandbox may send its key to? Records no use. Optional. */
  exists?(
    handle: string,
    who: { agentId: string; asker: string; where: Where; place?: string; device?: string },
  ): Promise<{ exists: boolean; allowsHosts: boolean }>;
  lookup(
    handle: string,
    who: { agentId: string; asker: string; where: Where; place?: string; device?: string },
  ): Promise<Lookup>;
}
export interface VaultRunDeps {
  source: ValueSource;
  reportMiss(r: {
    itemId: string;
    place: "terminal" | "http" | "browser" | "file" | "chat";
    traceId: string;
  }): void | Promise<void>;
}
export interface VaultCall {
  tool: string;
  args: unknown;
  traceId: string;
  agentId: string;
  asker: string;
  where: Where;
  place?: string;
  device?: string;
}
export type VaultRun =
  | {
      ok: true;
      display: unknown;
      output: string | AsyncIterable<string>;
      used: Array<{ handle: string; itemId: string }>;
      scrubMiss: boolean;
    }
  | {
      ok: false;
      display: unknown;
      used: Array<{ handle: string; itemId: string }>;
      error: {
        code: "permission.no_grant" | "permission.provider_label" | "validation.bad_input" | "provider.unavailable";
        message: string;
        handle?: string;
      };
    };
export interface ScrubberLike {
  scrub(text: string): string;
}
export interface VaultKit {
  run(
    deps: VaultRunDeps,
    call: VaultCall,
    exec: (args: unknown) => Promise<string | AsyncIterable<string>>,
  ): Promise<VaultRun>;
  createScrubber(secrets: readonly Secret[]): ScrubberLike;
  /** Every spelling of a value that must not show (the value, base64, hex, url-encoded ...). */
  spellings(value: string): string[];
}

/** The real kit: lib/vault-use. */
export const REAL_KIT: VaultKit = { run: runWithVault as VaultKit["run"], createScrubber, spellings: variantsOf };
let vaultKit: VaultKit = REAL_KIT;
/** A stand-in for tests; null puts the real one back. */
export function bindKit(k: VaultKit | null): void {
  vaultKit = k ?? REAL_KIT;
}
export const boundKit = (): VaultKit => vaultKit;

/** Where a value comes from, in the process that runs the command (the host's Vault service, or the device's filler). */
// Two ways it gets here, as with the host: the daemon hands over the Space's Vault (setTerminalHost), and a test binds a stand-in, which wins.
let valueSource: ValueSource | null = null;
let machineValues: ValueSource | null = null;
export function bindValues(v: ValueSource | null): void {
  valueSource = v;
}
export function bindMachineValues(v: ValueSource | null): void {
  machineValues = v;
}
export const boundValues = (): ValueSource | null => valueSource ?? machineValues;

// ---- secrets used in a session or a workspace ----------------------------------------------------------------------------------------------------------

/**
 * Values the host filled into commands (terminal.run with #Handle.field), kept in memory only, so everything that reads a screen back (run output, read, attach replay, live frames, status) goes
 * through the same scrubber. They are kept per workspace, not per tab: every tab of an agent's workspace is the same computer, where one person's command can print what another person's command
 * left (a tab's scrollback, a file, a process). A session on another computer keeps its own. A restart forgets them.
 */
const secretsByScope = new Map<string, Secret[]>();

/** What a session's screens are scrubbed of: its workspace's values when it is in one, else its own. */
export function scopeOf(x: { terminalId: string; host: string; agentId?: string | undefined }): string {
  return x.host === "agent_computer" && x.agentId !== undefined ? `ws:${x.agentId}` : `trm:${x.terminalId}`;
}
/** The scope of a session by its id, read from its row (a session nobody knows is its own). */
export function scopeOfId(db: Db, terminalId: string): string {
  const r = db.all("SELECT host, agent_id FROM terminal_sessions WHERE terminal_id = ?", terminalId)[0] as
    | { host?: unknown; agent_id?: unknown }
    | undefined;
  return scopeOf({
    terminalId,
    host: String(r?.host ?? ""),
    ...(typeof r?.agent_id === "string" ? { agentId: r.agent_id } : {}),
  });
}

export function rememberSecrets(scope: string, secrets: readonly Secret[]): void {
  const keep = secrets.filter((x) => x.value.length >= MIN_SECRET_LENGTH);
  if (keep.length === 0) return;
  const cur = secretsByScope.get(scope) ?? [];
  for (const x of keep) if (!cur.some((c) => c.handle === x.handle && c.value === x.value)) cur.push(x);
  secretsByScope.set(scope, cur);
}
export function scrubberFor(scope: string): ScrubberLike | null {
  const list = secretsByScope.get(scope);
  return list && list.length > 0 ? vaultKit.createScrubber(list) : null;
}
/** Every spelling of every value used in the scope: what a live frame must not show, even split across two frames. */
export function spellingsFor(scope: string): string[] {
  const out = new Set<string>();
  for (const x of secretsByScope.get(scope) ?? []) for (const v of vaultKit.spellings(x.value)) out.add(v);
  return [...out];
}
/** A tab of its own is forgotten when it closes; a workspace keeps its values for as long as this process runs, since its other tabs and files may still hold them. */
export const forgetSecrets = (scope: string): void => {
  if (scope.startsWith("trm:")) secretsByScope.delete(scope);
};
/** An agent gone to Trash: the values its workspace remembered are forgotten too (its tabs are closed, nothing of it is shown again). */
export const forgetAgentSecrets = (agentId: string): void => {
  secretsByScope.delete(`ws:${agentId}`);
};

/** Every remembered value forgotten: a test starting clean. */
export const forgetAllSecrets = (): void => {
  secretsByScope.clear();
};

/**
 * What `terminal.run` types is one long line (markers, the exit-code store, the tmux session id): a person watching the terminal sees the command and its output, never that line. The typed line, wrapped over
 * as many rows as the screen needs, is replaced by the bare command after the prompt. The markers the shell prints are the run's own and are dropped too. Every surface that returns a screen, a read, a
 * replay or a last line goes through `clean`, so this is the one place.
 */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const MARKER_ROW = /^__VYRE_(?:BEG|END)_[0-9a-f]+__(?::\d+)?$/;
export function hideRunLine(text: string): string {
  if (!text.includes("printf '%s") && !text.includes("__VYRE_")) return text;
  const rows = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const plain = rows[i]!.replace(ANSI, "");
    if (MARKER_ROW.test(plain.trim())) continue;
    const at = plain.indexOf(" printf '%s");
    const head = rows
      .slice(i, i + 4)
      .map((r) => r.replace(ANSI, ""))
      .join("");
    if (at < 0 || !/^ printf '%s\\n' '__VYRE_BEG_[0-9a-f]+__'; /.test(head.slice(at))) {
      out.push(rows[i]!);
      continue;
    }
    // the typed line ends at its own `unset __vyre_rc`, some rows on
    let j = i;
    while (j < rows.length && j < i + 200 && !rows[j]!.replace(ANSI, "").includes("unset __vyre_rc")) j++;
    if (j >= rows.length || j >= i + 200) {
      // still being typed or drawn: the part so far is hidden too
      out.push(plain.slice(0, at));
      break;
    }
    const joined = rows
      .slice(i, j + 1)
      .map((r) => r.replace(ANSI, ""))
      .join("");
    const body =
      /; (?:cd '[^']*' && )?\{ ([\s\S]*?)\n?(?:> ?)?\}; __vyre_rc=/.exec(joined) ??
      /eval "\$__vyre_env"; unset __vyre_env; ([\s\S]*?)\n?\); __vyre_rc=/.exec(joined);
    out.push(`${plain.slice(0, at).trimEnd()} ${body ? body[1]!.trim() : ""}`.trimEnd());
    i = j;
  }
  return out.join("\n");
}

/** Text from a screen, with every value used in the scope removed and the run's typed line hidden. */
export function clean(scope: string, text: string): string {
  const sc = scrubberFor(scope);
  return hideRunLine(sc ? sc.scrub(text) : text);
}

// ---- the keyboard ---------------------------------------------------------------------------------------------------------------------------------------

/** How long a hold lasts with its holder neither typing nor looking before the keyboard goes back to the agent. */
export const HOLD_IDLE_MS = 15 * 60_000;

/**
 * The person at the keyboard of a terminal now, or null. A hold nobody used for HOLD_IDLE_MS is over: it is read as not there (nothing a read does writes or emits; the stale row is replaced by the next
 * take and removed by the next give back).
 */
/**
 * One switch for a person taking an agent's terminal keyboard: ON by default (15 Nov, rc.29), OFF with VYRE_TERMINAL_TAKEOVER=0 on the Space server. It was off in rc.28 because a re-sent batch of keys ran twice; each batch
 * now carries a lease, a number and the sender's key and is applied at most once and in order (terminal.keys). Read at each call. With it off nothing reads as held: a hold stored before it went off blocks no one.
 */
export const takeOverOn = (): boolean => process.env["VYRE_TERMINAL_TAKEOVER"] !== "0";

export function holderOf(db: Db, terminalId: string, now: number): string | null {
  if (!takeOverOn()) return null;
  const r = (
    db.all(
      "SELECT person_id FROM terminal_hold WHERE terminal_id = ? AND seen >= ?",
      terminalId,
      now - HOLD_IDLE_MS,
    ) as Row[]
  )[0];
  return r ? s(r["person_id"]) : null;
}

/**
 * Does a person hold any terminal of this agent's workspace that the agent's work for `owner` waits on? Who, or null. A person who uses the agent without owning it works in a place of their own (a Unix
 * user): a hold in their place stops the agent's work for them and for nobody else, and a hold in the agent's own home is not stopped by it either.
 */
export function workspaceHolder(db: Db, agentId: string, now: number, owner: string): string | null {
  if (!takeOverOn()) return null;
  const inPlace =
    db.all("SELECT 1 AS n FROM terminal_person_places WHERE agent_id = ? AND person = ?", agentId, owner).length > 0;
  const r = (
    db.all(
      `SELECT h.person_id FROM terminal_hold h JOIN terminal_sessions t ON t.terminal_id = h.terminal_id WHERE t.agent_id = ? AND t.closed_at IS NULL AND h.seen >= ? AND ${
        inPlace ? "t.owner = ?" : "t.owner NOT IN (SELECT person FROM terminal_person_places WHERE agent_id = ?)"
      } LIMIT 1`,
      agentId,
      now - HOLD_IDLE_MS,
      ...(inPlace ? [owner] : [agentId]),
    ) as Row[]
  )[0];
  return r ? s(r["person_id"]) : null;
}

export function setHold(db: Db, terminalId: string, personId: string, now: number): void {
  typedHashes.delete(terminalId);
  db.run("DELETE FROM terminal_hold WHERE terminal_id = ?", terminalId);
  // a new take-over is a new lease: whatever the last holder had in flight is over, and nothing of it is kept
  db.run("DELETE FROM terminal_lease WHERE terminal_id = ?", terminalId);
  db.run("DELETE FROM terminal_key_batch WHERE terminal_id = ?", terminalId);
  db.run(
    "INSERT INTO terminal_hold (terminal_id, person_id, since, seen) VALUES (?, ?, ?, ?)",
    terminalId,
    personId,
    now,
    now,
  );
}

/** The keyed hashes of the batches of each live lease (handlers/sessions.ts, keys): memory only, gone when the lease ends. */
export const typedHashes = new Map<string, Map<string, string>>();

export function dropHold(db: Db, terminalId: string): void {
  typedHashes.delete(terminalId);
  db.run("DELETE FROM terminal_hold WHERE terminal_id = ?", terminalId);
  db.run("DELETE FROM terminal_lease WHERE terminal_id = ?", terminalId);
  // the lease is over: nothing of its batches is kept
  db.run("DELETE FROM terminal_key_batch WHERE terminal_id = ?", terminalId);
}

/** The lease of the take-over in force, or null when it has none (a read: nothing is written). */
export function peekLease(db: Db, terminalId: string): { lease: string; nextSeq: number } | null {
  const r = (db.all("SELECT lease, next_seq FROM terminal_lease WHERE terminal_id = ?", terminalId) as Row[])[0];
  return r ? { lease: s(r["lease"]), nextSeq: Number(r["next_seq"]) } : null;
}

/** The lease of the take-over in force: its id and the number the next batch of keys must carry. A take-over made before leases existed is given one when its holder next asks. */
export function leaseOf(db: Db, terminalId: string, now: number): { lease: string; nextSeq: number } {
  const r = (db.all("SELECT lease, next_seq FROM terminal_lease WHERE terminal_id = ?", terminalId) as Row[])[0];
  if (r) return { lease: s(r["lease"]), nextSeq: Number(r["next_seq"]) };
  const lease = mintId("lse", now);
  db.run("INSERT OR REPLACE INTO terminal_lease (terminal_id, lease, next_seq) VALUES (?, ?, 1)", terminalId, lease);
  return { lease, nextSeq: 1 };
}

/** The holder typed or looked: the hold is in use. */
export function touchHold(db: Db, terminalId: string, personId: string, now: number): void {
  db.run("UPDATE terminal_hold SET seen = ? WHERE terminal_id = ? AND person_id = ?", now, terminalId, personId);
}
