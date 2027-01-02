// @reads /modules/computers/migrations/0001_init.sql
// @reads /modules/computers/migrations/0002_nodes.sql
// @reads /modules/computers/migrations/0003_claims.sql
// @reads /modules/computers/migrations/0004_migration.sql
// @reads /modules/computers/migrations/0005_browser_hold.sql
// @reads /modules/computers/migrations/0006_browser_pause.sql
// @reads /modules/computers/migrations/0007_chrome_chats.sql
// Durable rows of the computers module (agent computers, recordings, tickets, timeline steps, signed-in sessions), the port to the machine that runs the containers, and the helpers
// every computers handler shares. Every statement names a computers_* table, which is all ctx.db lets a module touch. The migration file is the one source of the schema.
import { readFileSync } from "node:fs";
import { createScrubber, MIN_SECRET_LENGTH } from "../../lib/vault-use/index.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { mintUuid } from "../../lib/ids.ts";
import type { ErrorCode, EventName } from "../../packages/contracts/src/types.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}

/** The part of the host Ctx these handlers read. A test passes a small object; the host passes the full Ctx. */
export interface CompCtx {
  space: string;
  principal: { kind: "person" | "agent" | "actor" | "service"; id: string };
  actingFor?: string | undefined;
  /** the call was only passed on for someone, so it has that someone's standing (lib/trust.ts isForwarded) */
  forwarded?: boolean | undefined;
  run?: string | undefined;
  thread?: string | undefined;
  /** why the engine started the turn this call is made in, and the message that started it (set only by the engine's own record) */
  turn?: { kind: string; messageId?: string; authorKind?: string; authorId?: string } | undefined;
  trace: { traceId: string };
  now(): number;
  db: Db;
  emit(name: EventName, subject: string, payload: unknown): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  authorize(
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string | null },
  ): { effect: "allow" | "deny" | "hold" };
  log: {
    debug(msg: string, attrs?: Record<string, unknown>): void;
    info(msg: string, attrs?: Record<string, unknown>): void;
    warn(msg: string, attrs?: Record<string, unknown>): void;
  };
}

export function raise(
  ctx: Pick<CompCtx, "trace">,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): never {
  throw fail(code, ctx.trace.traceId, { message, ...(details ? { details } : {}) });
}

/** Who did it: the person an agent acts for, else the caller. */
export const actorOf = (ctx: Pick<CompCtx, "principal" | "actingFor">): string => ctx.actingFor ?? ctx.principal.id;

export const DEFAULT_TAB_LIMIT = 8;
export const DEFAULT_IDLE_MINUTES = 10;
export const TICKET_MS = 60_000;

export type CompState = "provisioning" | "asleep" | "waking" | "working" | "takeover" | "error";
export type HostKind = "server" | "vm";

// ---- the machine the containers run on -------------------------------------------------------------------------------------------------------------------

export interface Probe {
  running: boolean;
  busy: boolean;
  tabs: number;
  caption?: string;
  lastFrameAt?: number;
  diskBytes?: number;
}
export interface SessionInfo {
  site: string;
  signedInAs?: string;
  since: number;
  lastSeen: number;
}
export interface RecordResult {
  events?: string;
  har?: string;
  durationMs?: number;
}

/**
 * What the machine that runs agent computers does (ARCH 6.6, 7.2: one container `vyre-comp-<agent>` per agent, `agentd` inside). The module never starts a process or opens a socket itself;
 * the host binds one of these (impl.ts builds the Docker one). Every method names the computer by id and answers within seconds; a computer that is asleep has no running container.
 */
export interface ComputerHost {
  readonly kind: HostKind;
  /** Create the container (stopped) and its profile disk. */
  create(a: {
    computerId: string;
    agentId: string;
    tabLimit: number;
    idleSleepMinutes: number;
  }): Promise<{ diskBytes?: number }>;
  /** Unseal the profile disk and start the container; resolves when agentd answers. */
  start(a: { computerId: string; tabLimit: number; agentId?: string }): Promise<void>;
  /** Seal the profile disk and stop the container. Returns the signed-in sites it saw, for the list that must be there while the computer sleeps, and whether the last home sync finished (a machine that keeps a working copy wipes it only then). */
  stop(a: {
    computerId: string;
    reason: "idle" | "requested" | "remove";
    agentId?: string;
  }): Promise<{ sessions?: SessionInfo[]; diskBytes?: number; homeSynced?: boolean }>;
  /** Remove the container and its profile disk. */
  remove(computerId: string): Promise<void>;
  probe(computerId: string): Promise<Probe>;
  /** 731: is it running with a road to the internet around the Space's address? And stop it hard. A host without these runs no such computer. */
  outside?(computerId: string): Promise<boolean>;
  cut?(computerId: string): Promise<void>;
  /** tabLimit, and the Vault channel (fillUrl and fillToken, held in agentd's memory only): agentd asks the host for one #Handle.field at a time over it. */
  configure(a: { computerId: string; tabLimit?: number; fillUrl?: string; fillToken?: string }): Promise<void>;
  /** The person's input replaces the agent's: agentd pauses the agent's tools and accepts the person's connection. */
  takeover(a: { computerId: string; personId: string }): Promise<void>;
  giveBack(computerId: string): Promise<void>;
  screenshot(computerId: string): Promise<{ bytes: Uint8Array; width: number; height: number }>;
  /** Where the live view is served from, for a ticket the viewer will present. `ws` is agentd's own WebSocket address on the machine that runs the container; it is for that machine's node relay and never goes to a viewer. */
  stream(a: {
    computerId: string;
    ticket: string;
  }): Promise<{ transport: "webrtc" | "mjpeg"; url: string; ws?: string }>;
  record(a: { computerId: string; recordingId: string; action: "start" | "stop" }): Promise<RecordResult>;
  /** Write the masked events and network log beside the video agentd saved, in the recording's folder under the agent's Files folder. */
  saveRecording(a: {
    computerId: string;
    recordingId: string;
    folderPath: string;
    events: string;
    har: string;
  }): Promise<void>;
  removeRecording(a: { computerId: string; recordingId: string; folderPath: string }): Promise<void>;
  sessions(computerId: string): Promise<SessionInfo[]>;
  signOut(a: { computerId: string; site: string }): Promise<boolean>;
  health(): Promise<{ ok: boolean; detail?: string; latencyMs?: number }>;
  /** What this machine has to give: memory and CPUs, for the host picker (how many more computers fit). */
  capacity?(): Promise<{ totalMb: number; freeMb: number; cpus: number; os: string; diskFreeMb?: number }>;
  /** Chrome's user-data folder of a computer that is asleep (its logins, cookies and history), as a tar, or null when it never had one. For the one-time move to the Space browser. */
  chromeData?(computerId: string): Promise<{ tar: Uint8Array } | null>;
  /** The address a port of this computer is reached at from this machine, or null while it is not running. */
  address?(computerId: string): Promise<string | null>;
  /** The last lines of a site's log: `~/sites/<slug>/site.log` by the shipped skill's convention. */
  siteLogs?(a: { computerId: string; slug: string; lines: number }): Promise<string[]>;
}

/** The host's Vault fill channel (P-L2_21): a token per computer and the address agentd posts to. Unbound, a computer has no Vault channel and refuses a #Handle. */
export interface FillBinding {
  issue(h: {
    computerId: string;
    agentId: string;
    asker: string;
    nodeId?: string;
    turn?: boolean;
    ttlMs?: number;
  }): Promise<{ fillToken: string; revoke(): void; extend?(): void; pause?(): void; resume?(): void }>;
  url(): string;
  /** Is this server's link to the Space private? A server's computers get a Vault channel only if it is. Absent: no server's computer does. */
  nodeSecure?(nodeId: string): boolean;
}
let fill: FillBinding | null = null;
export function bindFill(b: FillBinding | null): void {
  fill = b;
}
export const boundFill = (): FillBinding | null => fill;
/** The live grant per computer, so sleep and remove can end it. */
const fillGrants = new Map<string, { revoke(): void }>();
export function holdFill(computerId: string, g: { revoke(): void }): void {
  fillGrants.get(computerId)?.revoke();
  fillGrants.set(computerId, g);
}
export function dropFill(computerId: string): void {
  fillGrants.get(computerId)?.revoke();
  fillGrants.delete(computerId);
}

/** Builds the host for a computer that lives on a node (remote.ts registers it when it loads). */
type RemoteFactory = (db: Db, now: () => number, nodeId: string) => ComputerHost;
let remoteFactory: RemoteFactory | null = null;
export function bindRemote(f: RemoteFactory | null): void {
  remoteFactory = f;
}
/** The node a computer lives on, or null for the Space's own server. */
export function nodeOf(db: Db, computerId: string): string | null {
  const r = rowsOf(db, "SELECT node_id FROM computers_computers WHERE computer_id = ?", computerId)[0];
  return r && r["node_id"] !== null && r["node_id"] !== undefined ? String(r["node_id"]) : null;
}
/** The machine that runs this computer: its node's, or the Space's own. Unbound answers null. */
export function hostFor(ctx: Pick<CompCtx, "db" | "now">, computerId: string): ComputerHost | null {
  const node = nodeOf(ctx.db, computerId);
  if (node !== null) return remoteFactory ? remoteFactory(ctx.db, ctx.now, node) : null;
  return hostPort;
}

export { bindPersonalChrome, personalChrome } from "../../lib/personal-chrome.ts";
export type { PersonalChrome } from "../../lib/personal-chrome.ts";

let hostPort: ComputerHost | null = null;
export function bindHost(h: ComputerHost | null): void {
  hostPort = h;
}
export const boundHost = (): ComputerHost | null => hostPort;
export function hostOf(
  ctx: Pick<CompCtx, "trace"> & Partial<Pick<CompCtx, "db" | "now">>,
  computerId?: string,
): ComputerHost {
  if (computerId !== undefined && ctx.db && ctx.now) {
    const node = nodeOf(ctx.db, computerId);
    if (node !== null) {
      if (!remoteFactory)
        raise(ctx, "provider.unavailable", "Agent computers on a joined computer are not available on this host.");
      return remoteFactory(ctx.db, ctx.now, node);
    }
  }
  if (!hostPort) raise(ctx, "provider.unavailable", "Agent computers are not running on this host.");
  return hostPort;
}

/** Is this a Team Space? Only the labels ask (the Space server is "the Space" in a Team Space and "this computer" in a Personal one); the host binds the answer, unbound means team. */
let teamSpace: (space: string) => boolean = () => true;
export function bindTeam(f: ((space: string) => boolean) | null): void {
  teamSpace = f ?? (() => true);
}
export const isTeam = (space: string): boolean => teamSpace(space);
/** Agent computers are no longer a Team Space feature: a Personal Space runs them on a capable host (a server it added, or this computer with Docker). With no host, provision says so (hostOf) and the UI never offers it. Kept so callers need no change. */
export function needTeam(_ctx: Pick<CompCtx, "space" | "trace">): void {
  /* availability is a capable host, not the Space kind */
}

// ---- schema --------------------------------------------------------------------------------------------------------------------------------------------

const statements = (files: string[]): string[] =>
  files
    .map((f) => readFileSync(new URL(`./migrations/${f}`, import.meta.url), "utf8"))
    .join("\n")
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
const SCHEMA = statements(["0001_init.sql", "0002_nodes.sql"]);
/** Added after the first Spaces existed: every statement is IF NOT EXISTS, so a database that already has the first two gets it on its next use. */
const CLAIMS = statements(["0003_claims.sql"]);
const MIGRATION = statements(["0004_migration.sql"]);
const HOLD = statements(["0005_browser_hold.sql"]);
const PAUSE = statements(["0006_browser_pause.sql"]);
const CHATS = statements(["0007_chrome_chats.sql"]);
const ready = new WeakSet<object>();

export function ensure(db: Db): void {
  if (ready.has(db)) return;
  try {
    db.all("SELECT site FROM computers_sessions WHERE computer_id = ?", "probe");
  } catch {
    for (const stmt of SCHEMA) db.run(stmt);
  }
  try {
    db.all("SELECT claim_key FROM computers_claim WHERE claim_key = ?", "probe");
  } catch {
    for (const stmt of CLAIMS) db.run(stmt);
  }
  try {
    db.all("SELECT computer_id FROM computers_migration WHERE computer_id = ?", "probe");
  } catch {
    for (const stmt of MIGRATION) db.run(stmt);
  }
  try {
    db.all("SELECT profile_id FROM computers_browser_gone WHERE profile_id = ?", "probe");
  } catch {
    for (const stmt of HOLD) db.run(stmt);
  }
  try {
    db.all("SELECT profile_id FROM computers_browser_pause WHERE profile_id = ?", "probe");
  } catch {
    for (const stmt of PAUSE) db.run(stmt);
  }
  try {
    db.all("SELECT agent_id FROM computers_chrome_chats WHERE agent_id = ?", "probe");
  } catch {
    for (const stmt of CHATS) db.run(stmt);
  }
  ready.add(db);
}

export type Row = Record<string, unknown>;
export const rowsOf = (db: Db, sql: string, ...args: unknown[]): Row[] => db.all(sql, ...args) as Row[];
const str = (v: unknown): string => String(v ?? "");
const num = (v: unknown): number => Number(v ?? 0);
const opt = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));
const optNum = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : Number(v));

/** Contract ids are `<prefix>_<lowercase alphanumerics>`. */
export const mintId = (prefix: string, now: number = Date.now()): string =>
  `${prefix}_${mintUuid(now).replaceAll("-", "")}`;
const hex = (n: number): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- computers ---------------------------------------------------------------------------------------------------------------------------------------

export interface ComputerRow {
  nodeId?: string;
  computerId: string;
  agentId: string;
  state: CompState;
  caption?: string;
  tabs: number;
  tabLimit: number;
  idleSleepMinutes: number;
  host: HostKind;
  diskBytes?: number;
  lastFrameAt?: number;
  lastFrameFile?: string;
  lastActiveAt?: number;
  takeoverBy?: string;
  takeoverStep?: string;
  takeoverAt?: number;
  recordingId?: string;
  error?: string;
  createdAt: number;
}

export function computerOf(r: Row): ComputerRow {
  const out: ComputerRow = {
    computerId: str(r["computer_id"]),
    agentId: str(r["agent_id"]),
    state: str(r["state"]) as CompState,
    tabs: num(r["tabs"]),
    tabLimit: num(r["tab_limit"]),
    idleSleepMinutes: num(r["idle_sleep_minutes"]),
    host: str(r["host"]) as HostKind,
    createdAt: num(r["created_at"]),
  };
  const node = opt(r["node_id"]);
  if (node !== undefined) out.nodeId = node;
  const caption = opt(r["caption"]);
  if (caption !== undefined) out.caption = caption;
  const disk = optNum(r["disk_bytes"]);
  if (disk !== undefined) out.diskBytes = disk;
  const frame = optNum(r["last_frame_at"]);
  if (frame !== undefined) out.lastFrameAt = frame;
  const frameFile = opt(r["last_frame_file"]);
  if (frameFile !== undefined) out.lastFrameFile = frameFile;
  const active = optNum(r["last_active_at"]);
  if (active !== undefined) out.lastActiveAt = active;
  const by = opt(r["takeover_by"]);
  if (by !== undefined) out.takeoverBy = by;
  const step = opt(r["takeover_step"]);
  if (step !== undefined) out.takeoverStep = step;
  const at = optNum(r["takeover_at"]);
  if (at !== undefined) out.takeoverAt = at;
  const rec = opt(r["recording_id"]);
  if (rec !== undefined) out.recordingId = rec;
  const err = opt(r["error"]);
  if (err !== undefined) out.error = err;
  return out;
}

export function computerBy(db: Db, computerId: string): ComputerRow | null {
  const r = rowsOf(db, "SELECT * FROM computers_computers WHERE computer_id = ?", computerId)[0];
  return r ? computerOf(r) : null;
}

/** The contract's computer row. */
export function computerOut(c: ComputerRow) {
  return {
    computerId: c.computerId,
    agentId: c.agentId,
    state: c.state,
    ...(c.nodeId !== undefined ? { nodeId: c.nodeId } : {}),
    ...(c.caption !== undefined ? { caption: c.caption } : {}),
    tabs: c.tabs,
    tabLimit: c.tabLimit,
    host: c.host,
    ...(c.diskBytes !== undefined ? { diskBytes: c.diskBytes } : {}),
    ...(c.lastFrameAt !== undefined ? { lastFrameAt: c.lastFrameAt } : {}),
    ...(c.lastActiveAt !== undefined ? { lastActiveAt: c.lastActiveAt } : {}),
    ...(c.takeoverBy !== undefined ? { takeoverBy: c.takeoverBy } : {}),
    recording: c.recordingId !== undefined,
    ...(c.error !== undefined && c.state === "error" ? { error: c.error } : {}),
  };
}

export function noComputer(ctx: Pick<CompCtx, "trace">, computerId: string): never {
  raise(ctx, "validation.not_found", "There is no such agent computer.", { computerId });
}

/** For reading again a computer that access.ts already opened, and for the module's own jobs. An id from a caller goes through openComputer. */
export function needComputer(ctx: Pick<CompCtx, "db" | "trace">, computerId: string): ComputerRow {
  const c = computerBy(ctx.db, computerId);
  if (!c) noComputer(ctx, computerId);
  return c;
}

/** Set columns of one computer. Keys are column names; a value of null clears the column. */
export function setComputer(db: Db, computerId: string, cols: Record<string, string | number | null>): void {
  const keys = Object.keys(cols);
  if (keys.length === 0) return;
  db.run(
    `UPDATE computers_computers SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE computer_id = ?`,
    ...keys.map((k) => cols[k] as string | number | null),
    computerId,
  );
}

// ---- timeline -----------------------------------------------------------------------------------------------------------------------------------------

export interface StepRow {
  stepId: string;
  idx: number;
  at: number;
  by: "agent" | "person";
  caption: string;
  tool: string;
  frameFileId?: string;
  runId?: string;
  threadId?: string;
}

export function stepOf(r: Row): StepRow {
  const out: StepRow = {
    stepId: str(r["step_id"]),
    idx: num(r["idx"]),
    at: num(r["at"]),
    by: str(r["by_who"]) as "agent" | "person",
    caption: str(r["caption"]),
    tool: str(r["tool"]),
  };
  const f = opt(r["frame_file_id"]);
  if (f !== undefined) out.frameFileId = f;
  const run = opt(r["run_id"]);
  if (run !== undefined) out.runId = run;
  const th = opt(r["thread_id"]);
  if (th !== undefined) out.threadId = th;
  return out;
}

/** The contract's timeline step. */
export const stepOut = (s: StepRow) => ({
  stepId: s.stepId,
  idx: s.idx,
  at: s.at,
  caption: s.caption,
  tool: s.tool,
  ...(s.frameFileId ? { frameFileId: s.frameFileId } : {}),
  by: s.by,
  ...(s.runId ? { runId: s.runId } : {}),
});

/** Add one step to a computer's timeline (the next index). The tool handlers of the other computers packets call this too. */
export function addStep(
  db: Db,
  computerId: string,
  at: number,
  s: { by: "agent" | "person"; caption: string; tool: string; frameFileId?: string; runId?: string; threadId?: string },
): StepRow {
  const idx = num(
    rowsOf(
      db,
      "SELECT COALESCE(MAX(idx), -1) + 1 AS next FROM computers_timeline WHERE computer_id = ?",
      computerId,
    )[0]?.["next"],
  );
  const stepId = mintId("stp", at);
  db.run(
    "INSERT INTO computers_timeline (step_id, computer_id, idx, at, by_who, caption, tool, frame_file_id, run_id, thread_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    stepId,
    computerId,
    idx,
    at,
    s.by,
    s.caption,
    s.tool,
    s.frameFileId ?? null,
    s.runId ?? null,
    s.threadId ?? null,
  );
  return {
    stepId,
    idx,
    at,
    by: s.by,
    caption: s.caption,
    tool: s.tool,
    ...(s.frameFileId ? { frameFileId: s.frameFileId } : {}),
    ...(s.runId ? { runId: s.runId } : {}),
    ...(s.threadId ? { threadId: s.threadId } : {}),
  };
}

export function setStepCaption(db: Db, stepId: string, caption: string): void {
  db.run("UPDATE computers_timeline SET caption = ? WHERE step_id = ?", caption, stepId);
}

// ---- recordings ---------------------------------------------------------------------------------------------------------------------------------------

export interface RecordingRow {
  recordingId: string;
  computerId: string;
  agentId: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  folderPath: string;
  state: "recording" | "saved" | "processed";
  intents: string[];
  byPerson: string;
  taskId?: string;
}

export function recordingOf(r: Row): RecordingRow {
  let intents: string[] = [];
  try {
    const a = JSON.parse(str(r["intents"])) as unknown;
    if (Array.isArray(a)) intents = a.filter((x): x is string => typeof x === "string");
  } catch {
    intents = [];
  }
  const out: RecordingRow = {
    recordingId: str(r["recording_id"]),
    computerId: str(r["computer_id"]),
    agentId: str(r["agent_id"]),
    startedAt: num(r["started_at"]),
    folderPath: str(r["folder_path"]),
    state: str(r["state"]) as RecordingRow["state"],
    intents,
    byPerson: str(r["by_person"]),
  };
  const e = optNum(r["ended_at"]);
  if (e !== undefined) out.endedAt = e;
  const d = optNum(r["duration_ms"]);
  if (d !== undefined) out.durationMs = d;
  const t = opt(r["task_id"]);
  if (t !== undefined) out.taskId = t;
  return out;
}

export function recordingBy(db: Db, recordingId: string): RecordingRow | null {
  const r = rowsOf(db, "SELECT * FROM computers_recordings WHERE recording_id = ?", recordingId)[0];
  return r ? recordingOf(r) : null;
}

/** The contract's recording row. */
export const recordingOut = (r: RecordingRow) => ({
  recordingId: r.recordingId,
  computerId: r.computerId,
  agentId: r.agentId,
  startedAt: r.startedAt,
  ...(r.endedAt !== undefined ? { endedAt: r.endedAt } : {}),
  ...(r.durationMs !== undefined ? { durationMs: r.durationMs } : {}),
  folderPath: r.folderPath,
  state: r.state,
  intents: r.intents,
});

export const recordingFiles = (folderPath: string) => ({
  eventsPath: `${folderPath}/events.jsonl`,
  harPath: `${folderPath}/network.har`,
  videoPath: `${folderPath}/video.mp4`,
});

// ---- tickets -------------------------------------------------------------------------------------------------------------------------------------------

/** Somebody else has the controls of this computer: until they give them back, only they see its screen. */
export const takenByOther = (c: { state: string; takeoverBy?: string }, me: string): boolean =>
  c.state === "takeover" && c.takeoverBy !== me;

/** A one-use secret for a viewer's connection (kind "takeover" or "stream"). Only its hash is stored. */
export async function mintTicket(
  db: Db,
  kind: "takeover" | "stream",
  computerId: string,
  personId: string,
  now: number,
): Promise<{ ticket: string; expiresAt: number }> {
  const ticket = `cpt_${hex(24)}`;
  const expiresAt = now + TICKET_MS;
  db.run(
    "INSERT INTO computers_tickets (ticket_hash, kind, computer_id, person_id, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)",
    await sha256(ticket),
    kind,
    computerId,
    personId,
    expiresAt,
  );
  return { ticket, expiresAt };
}

/** The relay spends a ticket once. Returns who it was issued to and for which computer, or null (unknown, spent or expired). */
export async function redeemTicket(
  db: Db,
  ticket: string,
  now: number,
): Promise<{ kind: string; computerId: string; personId: string } | null> {
  ensure(db);
  const hash = await sha256(ticket);
  const r = rowsOf(db, "SELECT * FROM computers_tickets WHERE ticket_hash = ?", hash)[0];
  if (!r || (r["used_at"] !== null && r["used_at"] !== undefined) || num(r["expires_at"]) <= now) return null;
  const spent = db.run("UPDATE computers_tickets SET used_at = ? WHERE ticket_hash = ? AND used_at IS NULL", now, hash);
  return spent.changes === 1
    ? { kind: str(r["kind"]), computerId: str(r["computer_id"]), personId: str(r["person_id"]) }
    : null;
}

// ---- the agent's folder ----------------------------------------------------------------------------------------------------------------------------

/** The agent's Files folder id, for storing screenshots and for checking that a person may see a recording. */
export async function agentFolder(ctx: CompCtx, agentId: string): Promise<string | null> {
  try {
    const out = (await ctx.call("agents.get", { agentId })) as { agent?: { folderId?: string } };
    return out.agent?.folderId ?? null;
  } catch {
    return null;
  }
}

// ---- secrets used on a computer -------------------------------------------------------------------------------------------------------------------------

// The scrubber is lib/vault-use's (ARCH 6.11), the same one the engine and the terminal use, bound from the start: a daemon wires nothing for it, so a real Space scrubs (12 Nov: it was bound only
// in the test harness, and every browser answer went out as it came). Every value handed to a computer or a browser profile is remembered here, per computer, in memory only: the ones a tool typed
// (agentd and browserd report them as `used`) and the ones the Vault channel handed out for Vyre for Chrome to fill (handlers/fill.ts). A test may bind a stand-in; null puts the real one back.
export interface Secret {
  handle: string;
  itemId: string;
  value: string;
}
export interface ScrubberLike {
  scrub(text: string): string;
}
export interface ScrubKit {
  createScrubber(secrets: readonly Secret[]): ScrubberLike;
}
const REAL_SCRUB: ScrubKit = { createScrubber };
let scrubKit: ScrubKit = REAL_SCRUB;
export function bindKit(k: ScrubKit | null): void {
  scrubKit = k ?? REAL_SCRUB;
}
const secretsByComputer = new Map<string, Secret[]>();
/** Every value the Vault channel handed to each computer or profile, in order: a call reads which were handed out while it ran (a value it typed itself, or one Vyre for Chrome filled on its own). */
const handedOut = new Map<string, string[]>();
/**
 * The tabs of each computer or profile that a Vault value was filled into (review 12 Nov, finding 2). No picture of such a tab is kept or handed out while it is open: a text field shows what it holds,
 * a picture cannot be scrubbed, and going back in the tab's history can bring the filled page back, so navigating away does not end it; closing the tab does. "*" is a fill whose tab could not be told:
 * then no tab of it is pictured until the browser forgets it.
 */
const filledTabs = new Map<string, Set<string>>();
/** `handedOut`: the Vault channel handed these out (the fill service). A tool's own report of what it typed (`used`) is the same values again and is not a hand-out. */
export function rememberSecrets(computerId: string, secrets: readonly Secret[], o: { handedOut?: boolean } = {}): void {
  const keep = secrets.filter((x) => x.value.length >= MIN_SECRET_LENGTH);
  if (keep.length === 0) return;
  const cur = secretsByComputer.get(computerId) ?? [];
  for (const x of keep) if (!cur.some((c) => c.handle === x.handle && c.value === x.value)) cur.push(x);
  secretsByComputer.set(computerId, cur);
  if (o.handedOut !== false) {
    const h = handedOut.get(computerId) ?? [];
    h.push(...keep.map((x) => x.value));
    handedOut.set(computerId, h);
  }
}
/** Does this text hold a value the Vault handed to any agent computer (a key, a password) as written or URL-decoded? For a reader that sends text outward: a path or query must never carry one. Values under 8 characters (a PIN) are not matched, since they would refuse ordinary addresses; other encodings (base64, hex, split values) are not matched either: this is a net, not a guarantee. */
export function holdsHandedOutSecret(text: string): boolean {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    /* read it as written */
  }
  for (const list of secretsByComputer.values())
    for (const x of list) if (x.value.length >= 8 && (text.includes(x.value) || decoded.includes(x.value))) return true;
  return false;
}
export function forgetSecrets(computerId: string): void {
  secretsByComputer.delete(computerId);
  handedOut.delete(computerId);
  filledTabs.delete(computerId);
}
/** A mark of where the hand-outs of a computer stand now: what came after it is what a call was given while it ran. */
export const givenCount = (computerId: string): number => handedOut.get(computerId)?.length ?? 0;
export const handedSince = (computerId: string, mark: number): readonly string[] =>
  (handedOut.get(computerId) ?? []).slice(mark);
export function markFilledTab(computerId: string, tabId: string): void {
  const s = filledTabs.get(computerId) ?? new Set<string>();
  s.add(tabId);
  filledTabs.set(computerId, s);
}
export const filledTabsOf = (computerId: string): ReadonlySet<string> =>
  filledTabs.get(computerId) ?? new Set<string>();
/**
 * The tabs open now: a filled tab that is not among them was closed. A "*" (a fill whose tab could not be told) becomes a mark on every tab open now, which holds every tab that was open at the time
 * of the fill and is still open (and perhaps a newer one too: that is the safe side), so it ends like any mark, when those tabs are closed (second look, a).
 */
export function tabsOpen(computerId: string, open: readonly string[]): void {
  const s = filledTabs.get(computerId);
  if (!s) return;
  if (s.has("*") && open.length > 0) {
    s.delete("*");
    for (const t of open) s.add(t);
  }
  for (const t of [...s]) if (t !== "*" && !open.includes(t)) s.delete(t);
  if (s.size === 0) filledTabs.delete(computerId);
}
/** Text with every value filled on this computer removed. */
export function clean(computerId: string, text: string): string {
  const list = secretsByComputer.get(computerId);
  return list && list.length > 0 ? scrubKit.createScrubber(list).scrub(text) : text;
}
