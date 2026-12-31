// terminal: tmux sessions in an agent's workspace, on the Space server or on a person's computer (spec 2.7, 2.23; ARCH 6.7, 6.11, 7.2).
//   open / open_server / close / rename / list / get / status     the sessions, and what Home shows for starred ones
//   input / interrupt / resize / read / attach                     a person typing in the tab; the same session an agent used, so "Open terminal" shows its commands
//   run                                                            the terminal_run tool: one command, run in a session, output scrubbed of every Vault value filled into it
//   rules.get / rules.set / health
// The machine does the work through the TerminalHost port (projections.ts); this module keeps what Vyre knows about a session and enforces who may do what in it.
import { needDevice } from "../device-lock.ts";
import { lookedAt, MAX_TABS, tabUsed } from "../tab-tidy.ts";
import type { EdgeKey } from "../edge.ts";
import { armLineWatch, disarmLineWatch, NEEDLE_MAX } from "../line-watch.ts";
import { DEFAULT_TAIL, keepCmdLog, listCmdLogs, readCmdLog } from "../cmdlog.ts";
import { signinQuestion } from "../../../lib/signin-card.ts";
import { inBackground, movedTo } from "../../../lib/moved-commands.ts";
import { randomHex } from "../../../kernel/src/log/hash.ts";
import { hmac } from "../../../kernel/src/seal/wire.ts";
import { STOPPED_LINE } from "../stop-line.ts";
import { hasOwnPlace } from "../../../lib/asker-place.ts";
import {
  askerPlace,
  chatRevokeCommand,
  inOtherFolder,
  namesMirror,
  otherFolders,
  ownersHomeRefs,
  projectsNamed,
  removeCommand,
} from "../asker.ts";
import type { AskerPlace } from "../asker.ts";
import {
  MAX_RULES,
  MAX_RULE_CHARS,
  TICKET_MS,
  actorOf,
  boundHost,
  boundKit,
  boundPlace,
  boundValues,
  clean,
  commandsOf,
  ensure,
  forgetAgentSecrets,
  forgetSecrets,
  hostOf,
  insertSession,
  isTeam,
  judge,
  mintId,
  raise,
  rememberSecrets,
  rulesOf,
  sessionBy,
  sessionOf,
  sha256,
  ticketSecret,
  touch,
  workspacesFor,
  boundWorkspaceStatus,
  boundWorkspaceJobs,
  boundChatFolder,
  boundNotes,
  boundPlaceGrant,
  SESSION_SELECT,
  insertTab,
  scopeOf,
  dropHold,
  leaseOf,
  typedHashes,
  peekLease,
  takeOverOn,
  holderOf,
  setHold,
  workspaceHolder,
  HOLD_IDLE_MS,
  touchHold,
  uidOf,
  type Secret,
} from "../projections.ts";
import { KEYS_WORDS, agentTypes, changesKeys, lineCleared, lineOpen, personTyped } from "../typed.ts";
import { entryMatches, rulesStamps, segmentsOf } from "../projections.ts";
import { keepYes, takeYes } from "../key-allow.ts";
import type { KeyCommand } from "../key-allow.ts";
import { classify, QuotedHereDoc, referHandles, UnsurePlace } from "../fill.ts";
import type { HandleRef } from "../fill.ts";
import { HANDLE, SEALED } from "../../../lib/vault-use/index.ts";
import { judged, isDangerous, MAX_COMMAND_CHARS, withValues } from "../risk.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { NO_PLACE } from "../fleet.ts";
import type { ErrorCode } from "../../../packages/contracts/src/types.ts";
import type {
  HostKind,
  KeyPress,
  Lookup,
  Rules,
  SessionRow,
  TabBy,
  Target,
  TermCtx,
  TerminalHost,
  TermState,
  TurnPlace,
  ValueSource,
  VaultRun,
  Where,
} from "../projections.ts";
import { refusal } from "../../../lib/words/terms.ts";

type Row = Record<string, unknown>;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 32;
const DEFAULT_TIMEOUT_SEC = 120;
const REPLAY_LINES = 200;
const AGENT_SESSION = "agent";
/** How long keys sent with `capture` wait before the screen is read back: tmux has drawn them well inside it. */
const SETTLE_MS = 15;

const TITLE: Readonly<Record<HostKind, string>> = {
  agent_computer: "Workspace",
  space_server: "Space server",
  device: "This computer",
};

export function terminalRow(x: SessionRow) {
  return {
    terminalId: x.terminalId,
    name: x.name,
    host: x.host,
    hostTitle: x.hostTitle,
    ...(x.agentId === undefined ? {} : { agentId: x.agentId }),
    ...(x.computerId === undefined ? {} : { computerId: x.computerId }),
    ...(x.deviceId === undefined ? {} : { deviceId: x.deviceId }),
    cwd: x.cwd,
    state: x.state,
    exitCode: x.exitCode,
    named: x.named,
    cols: x.cols,
    rows: x.rows,
    createdAt: x.createdAt,
    lastActiveAt: x.lastActiveAt,
    ...(x.runId === undefined ? {} : { runId: x.runId }),
    ...(x.by === undefined ? {} : { by: x.by }),
    ...(x.heldBy === undefined ? {} : { heldBy: x.heldBy }),
    ...(x.threadId === undefined ? {} : { threadId: x.threadId }),
    ...(x.owner === "" || x.by?.kind !== "person" ? {} : { ownerId: x.owner }),
  };
}

/**
 * What an event about a terminal on an agent's computer says (who opened it, its name, the exit code and time of a command, who holds the keyboard) is said to the person it is for, never to everyone who may view the
 * agent: the people who use a shared agent each work in a place of their own (F30).
 */
function emitOpts(ctx: TermCtx, terminalId: string): { vis: "private" } | undefined {
  return sessionBy(ctx.db, terminalId)?.host === "agent_computer" ? { vis: "private" } : undefined;
}

/** A session that is still there. A closed one is gone for every action but `get`. */
/** The watch of one command: the Run and the command's own row. */
const watchIdOf = (runId: string, commandRow: number): string => `wch_${runId}_${commandRow}`;

function live(ctx: TermCtx, id: string): SessionRow {
  lookedAt(ctx, id);
  const x = sessionBy(ctx.db, id);
  if (!x || x.closedAt !== undefined)
    raise(ctx, "validation.not_found", "There is no such terminal.", { terminalId: id });
  return fresh(ctx, x);
}

/** A row as it is now: a hold nobody used for 15 minutes is over and is not shown. */
export function fresh(ctx: TermCtx, x: SessionRow): SessionRow {
  if (x.heldBy === undefined || (x.heldSeen ?? 0) >= ctx.now() - HOLD_IDLE_MS) return x;
  const { heldBy: _h, heldSeen: _s, ...rest } = x;
  void _h;
  void _s;
  return rest;
}

// ---- who may be in a workspace ---------------------------------------------------------------------------------------------------------------------------

interface AgentFacts {
  ownerId?: string;
  kind?: string;
  runtime?: string;
  name?: string;
  folderId?: string;
}

// ---- the workspace a call works in, and who it is there ----------------------------------------------------------------------------------------------------

export interface WorkScope {
  /** The agent whose workspace it is. */
  agentId: string;
  /** Set when the caller is a helper, subagent or crew member working under that agent: its own tab in the parent's workspace, labelled with its name. */
  helper?: { name: string };
}

const MAX_HOPS = 4;

/**
 * The workspace an agent's terminal call works in (owner, 6 Nov: helpers, subagents and crew an agent starts get a terminal in the parent's workspace, each in a tab of its own). A call from a helper
 * thread climbs to the chat the helper was started under, and the workspace is the agent of that chat: the helper itself when it is the same agent, else the chat's first agent. Anything the climb cannot
 * read leaves the caller in its own workspace. Only the helper's own chain is ever read, so a helper never reaches another person's workspace.
 */
export async function workScope(ctx: TermCtx, agentId: string): Promise<WorkScope> {
  if (ctx.thread === undefined || !ctx.call) return { agentId };
  type Th = { kind?: string; title?: string; parentThreadId?: string; agents?: Array<{ agentId: string }> };
  const get = async (threadId: string): Promise<Th | undefined> => {
    try {
      return ((await ctx.call!("threads.get", { threadId })) as { thread?: Th } | undefined)?.thread;
    } catch {
      return undefined;
    }
  };
  const first = await get(ctx.thread);
  if (first?.kind !== "helper" || first.parentThreadId === undefined) return { agentId };
  let top: Th | undefined = first;
  for (let i = 0; i < MAX_HOPS && top?.kind === "helper" && top.parentThreadId !== undefined; i++)
    top = await get(top.parentThreadId);
  const lead = top?.agents?.map((a) => a.agentId) ?? [];
  const ws = lead.includes(agentId) ? agentId : lead[0];
  if (ws === undefined) return { agentId };
  let name = (first.title ?? "").trim();
  if (ws !== agentId) {
    try {
      const n = ((await ctx.call("agents.get", { agentId })) as { agent?: { name?: string } } | undefined)?.agent?.name;
      if (n) name = n;
    } catch {
      /* the title stands */
    }
  }
  return { agentId: ws, helper: { name: (name || "helper").slice(0, 60) } };
}

/** Who a session is a tab of, for the call that opens it. */
async function tabFor(ctx: TermCtx, scope: WorkScope | undefined): Promise<TabBy> {
  if (ctx.principal.kind === "agent")
    return scope?.helper ? { kind: "helper", name: scope.helper.name } : { kind: "agent" };
  return { kind: "person" };
}

/**
 * Whose workspace this is to enter (owner, 6 Nov): an agent in its own; a person in their own Assistant's (or any agent of theirs); owners and admins (the ones who hold Manage) in a team agent's; a person who may only use a team agent, in a place of their own that nobody else enters;
 * nobody else, and never in another person's Assistant or outside agent, whatever their role, since that is private to its person.
 */
export async function mayEnterWorkspace(ctx: TermCtx, agentId: string): Promise<boolean> {
  return (await entry(ctx, agentId)) === "yes";
}

/** What agents.get said of an agent, asked once per call however many sessions it has (a status poll of many tabs). */
export type Facts = Map<string, Promise<{ agent?: AgentFacts; failed?: "not_found" | "error" }>>;
const lookup = (
  ctx: TermCtx,
  agentId: string,
  facts?: Facts,
): Promise<{ agent?: AgentFacts; failed?: "not_found" | "error" }> => {
  const have = facts?.get(agentId);
  if (have) return have;
  const p = (async () => {
    try {
      const agent = ((await ctx.call?.("agents.get", { agentId })) as { agent?: AgentFacts } | undefined)?.agent;
      return agent === undefined ? { failed: "not_found" as const } : { agent };
    } catch (e) {
      return {
        failed:
          (e as { error?: { code?: unknown } } | null)?.error?.code === "validation.not_found"
            ? ("not_found" as const)
            : String((e as { error?: { code?: unknown } } | null)?.error?.code ?? "").startsWith("permission.")
              ? ("not_found" as const) // an agent a person may not read is one they may not enter: no access, not a fault to try again
              : ("error" as const),
      };
    }
  })();
  facts?.set(agentId, p);
  return p;
};

/**
 * The place a person has in a shared agent's workspace (owner, 13 Nov, P7 section 10 item 6: a turn sees only the asker's work folder plus the agent's own home): a folder, a shell environment and a tmux
 * server of their own, for a person who uses the agent without owning it. None for the agent's owner (the agent's home is theirs, as it was before), for a person's own Assistant or an outside agent (private
 * to one person already), and for a turn acting for nobody (the agent itself). `person` is who the session is for: the person an agent acts for, or the person typing.
 */
export async function askerPlaceFor(
  ctx: TermCtx,
  agentId: string,
  person: string,
  facts?: Facts,
): Promise<AskerPlace | undefined> {
  if (ctx.call === undefined || !person.startsWith("usr_")) return undefined;
  const got = await lookup(ctx, agentId, facts);
  // FAIL CLOSED: who the asker is, and whether they own the agent, must be known. A failure to read the agent opens nothing, never the owner's home (and is never remembered as an answer)
  if (got.failed !== undefined)
    raise(ctx, "provider.unavailable", "Could not open the computer. Try again.", { reason: "agent_unreadable" });
  if (!hasOwnPlace(got.agent, agentId, person)) return undefined;
  // a person who left the Space: their folder is unreachable at once, and removed when the Trash time is over (onPersonGone)
  if (ctx.db.all("SELECT person FROM terminal_person_gone WHERE person = ?", person).length > 0)
    raise(ctx, "permission.role_lacks_permission", "This person is no longer in the Space.", { reason: "person_gone" });
  const uid = uidOf(ctx.db, person, ctx.now());
  if (uid === null)
    raise(ctx, "provider.unavailable", "This computer has no room for more people. Ask an admin.", {
      reason: "no_uid",
    });
  // may they read what Files shows them of the agent's folder (the mirror): Files' own view rule, as them
  const folder = got.agent?.folderId;
  const files =
    folder !== undefined &&
    ctx.authorize({ perm: null, level: "view" }, { type: "folder", id: folder }).effect === "allow";
  return askerPlace(person, uid, files);
}

/**
 * What the tool layer refuses in a turn that has a place of its own: a working directory or a command that names another person's folder, or the folder of a project the person is not on. A shell can
 * still build a path the text does not show (`cd ..; cat`): that is the user id, which one container cannot split (see the report).
 */
async function keepOut(
  ctx: TermCtx,
  place: AskerPlace,
  agentId: string,
  texts: ReadonlyArray<string | undefined>,
): Promise<void> {
  for (const text of texts) {
    if (text === undefined || text === "") continue;
    // the agent's own home (its owner's sign-ins, history, keys): a person's own folder is their home, so nothing of the agent's is theirs to name
    if (ownersHomeRefs(text).length > 0)
      raise(ctx, "permission.role_lacks_permission", "That is the agent's own home. Work in your own folder.", {
        reason: "owners_home",
      });
    // the mirror of the agent's Files folder: only for a person who may view that folder in Files
    if (namesMirror(text)) {
      const folder = (await lookup(ctx, agentId)).agent?.folderId;
      if (
        folder === undefined ||
        ctx.authorize({ perm: null, level: "view" }, { type: "folder", id: folder }).effect !== "allow"
      )
        raise(ctx, "permission.role_lacks_permission", "That folder in Files is not one you may open.", {
          reason: "files_folder",
        });
    }
    if (otherFolders(text, place.uid).length > 0 || inOtherFolder(text, place.uid))
      raise(ctx, "permission.role_lacks_permission", "That is another person's folder. Work in your own.", {
        reason: "other_persons_folder",
      });
    for (const project of projectsNamed(text))
      if (ctx.authorize({ perm: null, level: "view" }, { type: "project", id: project }).effect !== "allow")
        raise(
          ctx,
          "permission.role_lacks_permission",
          "You are not on that project, so its folder is not yours to use.",
          {
            reason: "project_folder",
            projectId: project,
          },
        );
  }
}

/** May the caller enter this agent's workspace: yes, no, or unknown (agents.get failed for another reason than not found: try again, never a refusal that is not true). */
async function entry(ctx: TermCtx, agentId: string, facts?: Facts): Promise<"yes" | "no" | "unknown"> {
  if (ctx.principal.kind === "agent")
    return ctx.principal.id === agentId || (await workScope(ctx, ctx.principal.id)).agentId === agentId ? "yes" : "no";
  // the host and the services it runs; never a service a tenant made (an Automation, a public form, a site), which holds only the grants it was given
  if (isTrustedService(ctx.principal)) return "yes";
  const me = actorOf(ctx);
  const got = ctx.call === undefined ? {} : await lookup(ctx, agentId, facts);
  // an agent this caller cannot even read is not one it may enter: another person's Assistant or outside agent reads as not found to everyone else, admins included, and Manage held over agents
  // in general must not open it (12 Nov, audit item 16). Any other failure is not an answer: unknown. Only where nothing can be asked (no ctx.call) does the role decide alone.
  if (got.failed === "not_found") return "no";
  if (got.failed === "error") return "unknown";
  const agent = got.agent;
  if (agent?.ownerId === me) return "yes";
  if (agent !== undefined && (agent.kind === "assistant" || agent.runtime === "outside")) return "no";
  if (ctx.authorize({ perm: null, level: "manage" }, { type: "agent", id: agentId }).effect === "allow") return "yes";
  // a person who may use the agent and does not own it works on its computer in a place of their own (their own Unix user): the computer is theirs to enter, and nothing in it but what is theirs
  if (
    hasOwnPlace(agent, agentId, me) &&
    ctx.authorize({ perm: null, level: "use" }, { type: "agent", id: agentId }).effect === "allow"
  )
    return "yes";
  return "no";
}

export async function needWorkspace(ctx: TermCtx, agentId: string, facts?: Facts): Promise<void> {
  const e = await entry(ctx, agentId, facts);
  if (e === "unknown")
    raise(
      ctx,
      "internal.unavailable",
      "Vyre could not check who may open this workspace just now. Try again in a moment.",
      { reason: "agent_unreadable" },
    );
  if (e === "no")
    raise(ctx, "permission.role_lacks_permission", "You do not have access to this agent's computer.", {
      reason: "workspace_private",
    });
}

/** What a call does with a session. `type`: anything that puts words in or changes it. `look`: reads it, or stops what runs in it. `close`: ends it. */
type Use = "type" | "look" | "close";

/** A shell on the Space server reaches everything on it, so every use asks the right that opening one asks (terminal.open_server), not only that the terminal is yours: a role can be taken away while it runs. */
function needServerShell(ctx: TermCtx, x: SessionRow): void {
  if (x.host !== "space_server" || isTrustedService(ctx.principal)) return;
  if (ctx.authorize({ perm: "server.services", level: "manage" }, { type: "space", id: ctx.space }).effect !== "allow")
    raise(ctx, "permission.role_lacks_permission", "Your role no longer includes the server's command line.", { reason: "server_shell" });
}

/** A session in a workspace is entered only by who may enter that workspace, one on a person's computer on that person's word. */
async function needAccess(ctx: TermCtx, x: SessionRow, facts?: Facts, use: Use = "type"): Promise<SessionRow> {
  // ending a shell is not using it: its owner may always do that. Reading it is using it
  if (use !== "close") needServerShell(ctx, x);
  await needDevice(ctx, x.host, use !== "type" && (ctx.principal.kind === "person" || (x.agentId !== undefined && x.agentId === ctx.principal.id)));
  if (x.host === "agent_computer" && x.agentId !== undefined) {
    await needWorkspace(ctx, x.agentId, facts);
    // a helper from another agent works in the parent's workspace in its own tab: it does not type in the parent's or a sibling's
    if (
      ctx.principal.kind === "agent" &&
      ctx.principal.id !== x.agentId &&
      x.actor !== undefined &&
      x.actor !== ctx.principal.id
    )
      raise(ctx, "permission.role_lacks_permission", "That tab belongs to another agent in this workspace.", {
        reason: "tab_not_yours",
      });
  }
  return x;
}

/** What terminal.get and terminal.list let a caller see of a session (its own, or one it may view), and needAccess for one in a workspace, as a yes or no: for a call about many sessions at once. */
async function mayRead(ctx: TermCtx, x: SessionRow, facts?: Facts): Promise<"yes" | "no" | "unknown"> {
  if (
    x.owner !== actorOf(ctx) &&
    ctx.authorize({ perm: null, level: "view" }, { type: "terminal", id: x.terminalId }).effect !== "allow"
  )
    return "no";
  try {
    await needAccess(ctx, x, facts, "look");
    return "yes";
  } catch (e) {
    return (e as { error?: { code?: unknown } } | null)?.error?.code === "internal.unavailable" ? "unknown" : "no";
  }
}

const unexpected = (ctx: TermCtx, what: string, e: unknown): never => {
  ctx.log.warn(`terminal: ${what} failed`, { reason: e instanceof Error ? e.message.slice(0, 120) : "unknown" });
  return raise(ctx, "internal.unexpected", `The terminal could not ${what}.`);
};

/** The machine's host for a session Vyre knows, told where the session lives first: after a restart, a sleep or a lost tmux the host finds it again and remakes it on use. */
async function hostFor(ctx: TermCtx, x: SessionRow): Promise<TerminalHost> {
  const h = hostOf(ctx);
  // who the session is for is decided here and never swallowed: a session of a person is never remade in the agent's own home because the answer failed
  const place =
    x.host === "agent_computer" && x.agentId !== undefined ? await askerPlaceFor(ctx, x.agentId, x.owner) : undefined;
  await adoptOn(ctx, h, x, undefined, place).catch((e: unknown) => {
    ctx.log.warn("terminal: could not find the session again", {
      reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
    });
  });
  return h;
}
const adoptOn = async (
  ctx: TermCtx,
  h: TerminalHost,
  x: SessionRow,
  facts?: Facts,
  known?: AskerPlace,
): Promise<void> => {
  if (!h.adopt) return;
  // a session of a person who uses the shared agent without owning it is made again in their own folder, as their own Unix user
  const place =
    known ??
    (x.host === "agent_computer" && x.agentId !== undefined
      ? await askerPlaceFor(ctx, x.agentId, x.owner, facts)
      : undefined);
  const target: Target = {
    host: x.host,
    ...(x.host === "agent_computer" && x.agentId !== undefined ? { agentId: x.agentId } : {}),
    ...(x.computerId === undefined ? {} : { computerId: x.computerId }),
    ...(x.deviceId === undefined ? {} : { deviceId: x.deviceId }),
  };
  await h.adopt({
    terminalId: x.terminalId,
    target,
    cols: x.cols,
    rows: x.rows,
    ...(x.cwd === "" ? {} : { cwd: x.cwd }),
    ...(place === undefined ? {} : { place }),
  });
};

// ---- one command at a time in a session ------------------------------------------------------------------------------------------------------------------------
// Two turns of the same agent (two chats at once, two helpers on one tab) would type into one shell: the second line becomes the first program's input, or their output mixes. Runs in one session wait
// for each other, in order, in this process (the daemon is the one process that types into its sessions). The wait counts against the command's own time limit; a command that waited it all out is not
// typed and nothing is interrupted, since what runs is another command.
const queues = new Map<string, Promise<unknown>>();
export const CLOSED_LINE = "That tab was closed before this command's turn came, so it did not run.";
export const VALUES_BUSY_LINE =
  "This tab is still running something, so no Vault value is handed to it. Wait for it to finish, or run the command in another tab.";
export const BUSY_LINE =
  "That terminal was busy with another command the whole time, so this one did not run. Name a session of your own (session) to run beside it.";
async function oneAtATime<T>(
  terminalId: string,
  timeoutMs: number,
  f: (leftMs: number) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const ahead = queues.get(terminalId);
  const before = ahead ?? Promise.resolve();
  let free!: () => void;
  const mine = new Promise<void>((r) => {
    free = r;
  });
  const tail = before.then(() => mine);
  queues.set(terminalId, tail);
  const t0 = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // nothing ahead: the command has its whole time
    if (ahead === undefined) return await f(timeoutMs);
    // a command waiting its turn whose own turn is stopped meanwhile leaves the queue and is never typed (seventh look X3)
    let onStop: (() => void) | undefined;
    const stopped = new Promise<"stopped">((r) => {
      onStop = () => r("stopped");
      if (signal?.aborted) r("stopped");
      else signal?.addEventListener("abort", onStop, { once: true });
    });
    const turn = await Promise.race([
      before.then(
        () => true,
        () => true,
      ),
      new Promise<false>((r) => {
        timer = setTimeout(() => r(false), timeoutMs);
      }),
      stopped,
    ]);
    if (onStop) signal?.removeEventListener("abort", onStop);
    if (turn === "stopped") throw Object.assign(new Error(STOPPED_LINE), { code: "stopped" });
    if (!turn) throw Object.assign(new Error(BUSY_LINE), { code: "queue_busy" });
    if (signal?.aborted) throw Object.assign(new Error(STOPPED_LINE), { code: "stopped" });
    return await f(Math.max(1000, timeoutMs - (Date.now() - t0)));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    free();
    if (queues.get(terminalId) === tail)
      void tail.then(() => {
        if (queues.get(terminalId) === tail) queues.delete(terminalId);
      });
  }
}

// ---- opening ------------------------------------------------------------------------------------------------------------------------------------------------

interface OpenInput {
  by?: TabBy;
  threadId?: string;
  host: HostKind;
  agentId?: string;
  computerId?: string;
  deviceId?: string;
  name?: string;
  cwd?: string;
  cols?: number;
  rows?: number;
  named?: boolean;
  clean?: boolean;
}

async function openSession(ctx: TermCtx, a: OpenInput, mapHostError: (e: unknown) => never): Promise<SessionRow> {
  ensure(ctx.db);
  if (a.host === "agent_computer") {
    // an agent's terminal needs a workspace, or a computer, that can run now, in any kind of Space
    if (a.agentId === undefined)
      raise(ctx, "validation.bad_input", "Say which agent's workspace to open the terminal in.");
    // in a Personal Space with nothing to run it on now, say why and what would fix it (12 Nov, f-wire binds the real Space kind): a Team Space is not the answer
    if (!isTeam(ctx.space) && !(await workspacesFor(a.agentId))) {
      // the agent's name when this caller may read it (agents.get answers another person's private agent as not found)
      const name = ctx.call === undefined ? undefined : (await lookup(ctx, a.agentId)).agent?.name;
      raise(ctx, "provider.unavailable", noComputerLine(name), { reason: "no_workspace_computer" });
    }
    await needWorkspace(ctx, a.agentId);
  }
  if (a.host === "device") {
    if (a.deviceId === undefined) raise(ctx, "validation.bad_input", "Say which computer to open the terminal on.");
  }
  await needDevice(ctx, a.host);
  const now = ctx.now();
  const owner = actorOf(ctx);
  if (a.host === "agent_computer" && a.agentId !== undefined) {
    const [tabs] = ctx.db.all(
      "SELECT COUNT(*) AS n FROM terminal_sessions WHERE owner = ? AND agent_id = ? AND host = 'agent_computer' AND closed_at IS NULL",
      owner,
      a.agentId,
    ) as Row[];
    if (Number(tabs?.["n"] ?? 0) >= MAX_TABS)
      raise(
        ctx,
        "validation.precondition_failed",
        `This computer already has ${MAX_TABS} terminal tabs open. Close one before opening another.`,
        { reason: "too_many_tabs" },
      );
  }
  const cols = a.cols ?? DEFAULT_COLS;
  const rows = a.rows ?? DEFAULT_ROWS;
  const terminalId = mintId("trm", now);
  const n = Number(
    (
      ctx.db.all("SELECT COUNT(*) AS n FROM terminal_sessions WHERE owner = ? AND closed_at IS NULL", owner) as Row[]
    )[0]?.["n"] ?? 0,
  );
  const name = (a.name ?? "").trim().slice(0, 80) || `Terminal ${n + 1}`;
  // the agent's id names a machine only for its own computer; an agent's session on a person's computer is that computer's
  const target: Target = {
    host: a.host,
    ...(a.agentId === undefined || a.host !== "agent_computer" ? {} : { agentId: a.agentId }),
    ...(a.computerId === undefined ? {} : { computerId: a.computerId }),
    ...(a.deviceId === undefined ? {} : { deviceId: a.deviceId }),
  };
  // a person who uses a shared agent without owning it works in a folder of their own (asker.ts)
  let place =
    a.host === "agent_computer" && a.agentId !== undefined ? await askerPlaceFor(ctx, a.agentId, owner) : undefined;
  if (place !== undefined) await keepOut(ctx, place, a.agentId as string, [a.cwd]);
  let started: { cwd: string; title?: string } | undefined;
  for (let tries = 0; started === undefined; tries++) {
    try {
      started = await hostOf(ctx).open({
        terminalId,
        target,
        name,
        ...(a.cwd === undefined ? {} : { cwd: a.cwd }),
        ...(a.clean ? { clean: true } : {}),
        cols,
        rows,
        folders: rulesOf(ctx.db, owner).folders,
        ...(place === undefined ? {} : { place }),
      });
    } catch (e) {
      // a folder of this uid that is someone else's is a fault, never a reason to give the person another uid: a person keeps one uid in the whole Space, and their files on other agents stay theirs
      if ((e as { code?: unknown } | null)?.code === "squatted")
        raise(ctx, "provider.unavailable", "Your space on this computer could not be opened. Ask an admin.", {
          reason: "place_unavailable",
        });
      return mapHostError(e);
    }
  }
  // where this person's folder was made, so a leaver's cleanup touches only those workspaces
  if (place !== undefined && a.agentId !== undefined)
    ctx.db.run(
      "INSERT INTO terminal_person_places (agent_id, person) VALUES (?, ?) ON CONFLICT (agent_id, person) DO NOTHING",
      a.agentId,
      place.person,
    );
  const row: SessionRow = {
    terminalId,
    name,
    named: a.named ?? (a.name !== undefined && a.name.trim() !== ""),
    host: a.host,
    hostTitle: started.title ?? TITLE[a.host],
    ...(a.agentId === undefined ? {} : { agentId: a.agentId }),
    ...(a.computerId === undefined ? {} : { computerId: a.computerId }),
    ...(a.deviceId === undefined ? {} : { deviceId: a.deviceId }),
    ...(a.by === undefined ? {} : { by: a.by, actor: ctx.principal.id }),
    cwd: started.cwd,
    state: "idle",
    exitCode: null,
    cols,
    rows,
    owner,
    ...(ctx.run === undefined ? {} : { runId: ctx.run }),
    createdAt: now,
    lastActiveAt: now,
  };
  insertSession(ctx.db, row);
  if (a.by !== undefined) insertTab(ctx.db, terminalId, a.by, ctx.principal.id, ctx.thread);
  ctx.emit(
    "terminal.opened",
    terminalId,
    {
      terminalId,
      host: a.host,
      ...(a.agentId === undefined ? {} : { agentId: a.agentId }),
      by: owner,
    },
    emitOpts(ctx, terminalId),
  );
  return row;
}

const unavailable =
  (ctx: TermCtx) =>
  (e: unknown): never => {
    if (e && typeof e === "object" && "error" in e) throw e; // already a shaped error (no host bound)
    // a workspace that would not start says why in its own plain words (no image on the server, no room, Docker not answering); the lines after the first are for Copy details
    if (e instanceof Error && (e as { workspace?: unknown }).workspace === true) {
      ctx.log.warn("terminal: workspace did not start", { reason: e.message.slice(0, 160) });
      const [first = "The workspace did not start.", ...rest] = e.message.split("\n");
      // why, for the app: no image, no Docker or no machine for workspaces (it cannot run here) apart from waiting for room or an agent in Trash (it will, or it is gone)
      const code = (e as { code?: unknown }).code;
      const reason = e.message === NO_PLACE ? "no_place" : typeof code === "string" ? code : "unavailable";
      return raise(ctx, "provider.unavailable", first.slice(0, 300), {
        reason,
        ...(rest.length > 0 ? { detail: rest.join("\n").slice(0, 600) } : {}),
      });
    }
    ctx.log.warn("terminal: open failed", { reason: e instanceof Error ? e.message.slice(0, 120) : "unknown" });
    return raise(
      ctx,
      "provider.unavailable",
      "That computer did not start a terminal. Check that it is on and try again.",
    );
  };

export async function open(ctx: TermCtx, input: Omit<OpenInput, "host"> & { host?: HostKind; own?: boolean }) {
  if (input.own === true) return openOwn(ctx, input);
  // an agent that names no host opens a tab in its workspace: its own, or its parent's when it is a helper
  let host = input.host;
  let agentId = input.agentId;
  let scope: WorkScope | undefined;
  if (host === undefined) {
    if (ctx.principal.kind !== "agent" || !(await workspacesFor(ctx.principal.id)))
      raise(ctx, "validation.bad_input", "Say which computer to open the terminal on.");
    host = "agent_computer";
  }
  if (host === "agent_computer" && ctx.principal.kind === "agent") {
    scope = await workScope(ctx, agentId ?? ctx.principal.id);
    agentId = agentId === undefined || agentId === ctx.principal.id ? scope.agentId : agentId;
  }
  const by = await tabFor(ctx, scope);
  const name = input.name ?? (scope?.helper ? `helper: ${scope.helper.name}` : undefined);
  return {
    terminal: terminalRow(
      await openSession(
        ctx,
        { ...input, host, ...(agentId === undefined ? {} : { agentId }), ...(name === undefined ? {} : { name }), by },
        unavailable(ctx),
      ),
    ),
  };
}

/**
 * The agent's own terminal, there before anyone asks (14 Nov: no Attach). A person's call: the tab is the one the agent's commands go to (named `agent`, found by terminal.run for the person it acts for), so what the
 * agent runs shows in it. One per person and workspace: asked again it returns the one that is there.
 */
async function openOwn(ctx: TermCtx, input: Omit<OpenInput, "host"> & { own?: boolean }) {
  ensure(ctx.db);
  if (ctx.principal.kind === "agent")
    raise(ctx, "permission.no_grant", "An agent's own terminal opens by itself when it runs a command.");
  if (input.agentId === undefined) raise(ctx, "validation.bad_input", "Say whose terminal to open.");
  await needWorkspace(ctx, input.agentId);
  const found = ctx.db.all(
    `${SESSION_SELECT} WHERE s.owner = ? AND s.host = 'agent_computer' AND s.name = ? AND s.closed_at IS NULL AND s.agent_id = ? ORDER BY s.created_at DESC LIMIT 1`,
    actorOf(ctx),
    AGENT_SESSION,
    input.agentId,
  ) as Row[];
  if (found[0]) return { terminal: terminalRow(fresh(ctx, sessionOf(found[0]))) };
  return {
    terminal: terminalRow(
      await openSession(
        ctx,
        {
          host: "agent_computer",
          agentId: input.agentId,
          name: AGENT_SESSION,
          named: true,
          by: { kind: "agent" },
          ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
          ...(input.cols === undefined ? {} : { cols: input.cols }),
          ...(input.rows === undefined ? {} : { rows: input.rows }),
        },
        unavailable(ctx),
      ),
    ),
  };
}

export async function openServer(ctx: TermCtx, input: { name?: string; cwd?: string; cols?: number; rows?: number }) {
  return {
    terminal: terminalRow(
      await openSession(ctx, { ...input, host: "space_server" }, (e) => unexpected(ctx, "open", e)),
    ),
  };
}

// ---- reading ------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * A terminal of someone else's place on an agent's computer, or the agent's own one to a person who only uses it, is shown to the caller as a row that says it is there and nothing of what it holds: no
 * folder, no chat, no name, no one at the keyboard (F30). Only the person it belongs to sees the whole row (for the agent's own terminals, the agent's owner, who has no place of their own); a manager who uses the agent from a place of their own is shown the same hint and refused every call that enters it (not_yours).
 */
export async function foreign(ctx: TermCtx, x: SessionRow, facts: Facts): Promise<boolean> {
  if (x.host !== "agent_computer" || x.agentId === undefined || isTrustedService(ctx.principal)) return false;
  const me = actorOf(ctx);
  if (x.owner === me) return false;
  // fails closed: a caller who may not enter this agent's computer, or whom that cannot be told for, is shown nothing of it
  if ((await entry(ctx, x.agentId, facts)) !== "yes") return true;
  const got = ctx.call === undefined ? {} : await lookup(ctx, x.agentId, facts);
  if (got.failed !== undefined) return true;
  if (hasOwnPlace(got.agent, x.agentId, x.owner)) return true; // someone's own place
  if (!hasOwnPlace(got.agent, x.agentId, me)) return false; // the agent's owner: as before
  // the caller works in a place of their own: the agent's own terminals and its owner's are not theirs to look into, whoever they are and whatever they manage (managing an agent is not reading its
  // owner's terminals); an agent working for them is held to the same
  return true;
}

/** May the caller be told even that this terminal exists: not on an agent's computer they may not enter. */
export async function mayKnow(ctx: TermCtx, x: SessionRow, facts: Facts): Promise<boolean> {
  if (x.host !== "agent_computer" || x.agentId === undefined || isTrustedService(ctx.principal)) return true;
  return (await entry(ctx, x.agentId, facts)) === "yes";
}

/** Whose screen this is to see: who may enter the workspace, and there only their own terminal in their own place. Asked for a ticket, and again while a view is open (streamSees). */
async function needScreen(ctx: TermCtx, x: SessionRow, use: Use = "type"): Promise<SessionRow> {
  await needAccess(ctx, x, undefined, use);
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  return x;
}

/** A ticket for one view of this terminal by the caller, good once and for a minute. */
async function newTicket(ctx: TermCtx, terminalId: string): Promise<{ ticket: string; expiresAt: number }> {
  const now = ctx.now();
  const ticket = ticketSecret();
  const expiresAt = now + TICKET_MS;
  ctx.db.run(
    "INSERT INTO terminal_tickets (ticket_hash, terminal_id, person_id, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)",
    await sha256(ticket),
    terminalId,
    actorOf(ctx),
    expiresAt,
  );
  touch(ctx.db, terminalId, now);
  return { ticket, expiresAt };
}

/**
 * May the person who makes this call still see this terminal's screen? The host asks it as the person of an open view, every few seconds (host/src/routes/terminal-stream.ts). Asking does not count as using
 * the terminal. Only ever a person: as the host itself it is a no, because the host may see everything.
 */
export async function streamSees(ctx: TermCtx, input: { terminalId: string }): Promise<boolean> {
  ensure(ctx.db);
  if (ctx.principal.kind !== "person") return false;
  const x = sessionBy(ctx.db, String(input.terminalId));
  if (!x) return false;
  await needScreen(ctx, x, "look");
  return true;
}

/** What a terminal row says about a terminal that is not the caller's to see into. */
export function terminalHint(x: SessionRow) {
  return {
    terminalId: x.terminalId,
    name: "Someone else's terminal",
    host: x.host,
    hostTitle: TITLE[x.host],
    ...(x.agentId === undefined ? {} : { agentId: x.agentId }),
    cwd: "",
    state: "idle" as const,
    exitCode: null,
    named: false,
    cols: 0,
    rows: 0,
    createdAt: 0,
    lastActiveAt: 0,
    elsewhere: true,
  };
}

export async function list(
  ctx: TermCtx,
  input: {
    section?: "personal" | "shared" | "space";
    folderId?: string;
    host?: HostKind;
    state?: TermState[];
    cursor?: string;
    limit?: number;
  },
) {
  ensure(ctx.db);
  const me = actorOf(ctx);
  const all = (
    ctx.db.all(
      `${SESSION_SELECT} WHERE s.closed_at IS NULL ORDER BY s.last_active_at DESC, s.terminal_id DESC`,
    ) as Row[]
  )
    .map(sessionOf)
    .map((x) => fresh(ctx, x));
  const asAgent = ctx.principal.kind === "agent" ? ctx.principal.id : undefined;
  const mine = all.filter((x) => {
    // an agent lists the tabs of its own workspace, and a helper those it opened itself; never the person's other terminals
    if (asAgent !== undefined && !(x.host === "agent_computer" && (x.agentId === asAgent || x.actor === asAgent)))
      return false;
    if (input.host !== undefined && x.host !== input.host) return false;
    if (input.state !== undefined && !input.state.includes(x.state)) return false;
    if (input.folderId !== undefined && x.folderId !== input.folderId) return false;
    if (input.section === "personal" && x.owner !== me) return false;
    if (input.section === "shared" && (x.owner === me || x.host === "space_server")) return false;
    if (input.section === "space" && x.host !== "space_server") return false;
    return (
      x.owner === me ||
      ctx.authorize({ perm: null, level: "view" }, { type: "terminal", id: x.terminalId }).effect === "allow"
    );
  });
  const limit = Math.min(500, Math.max(1, input.limit ?? 100));
  const offset = input.cursor !== undefined && /^\d+$/.test(input.cursor) ? Number(input.cursor) : 0;
  const page = mine.slice(offset, offset + limit);
  const next = offset + page.length < mine.length ? String(offset + page.length) : undefined;
  const facts: Facts = new Map();
  const rows = [];
  for (const x of page) {
    if (!(await mayKnow(ctx, x, facts))) continue; // a person with no access to the agent is told nothing of its terminals
    rows.push((await foreign(ctx, x, facts)) ? terminalHint(x) : terminalRow(x));
  }
  return { terminals: rows, ...(next === undefined ? {} : { next }), total: mine.length - (page.length - rows.length) };
}

export async function get(ctx: TermCtx, input: { terminalId: string }) {
  ensure(ctx.db);
  const x = sessionBy(ctx.db, input.terminalId);
  if (!x) raise(ctx, "validation.not_found", "There is no such terminal.", { terminalId: input.terminalId });
  const f = fresh(ctx, x);
  const facts: Facts = new Map();
  if (!(await mayKnow(ctx, f, facts)))
    raise(ctx, "validation.not_found", "There is no such terminal.", { terminalId: input.terminalId });
  return { terminal: (await foreign(ctx, f, facts)) ? terminalHint(f) : terminalRow(f) };
}

export async function status(ctx: TermCtx, input: { terminalIds: string[] }) {
  ensure(ctx.db);
  const rows0 = input.terminalIds.map((id) => sessionBy(ctx.db, id)).filter((x): x is SessionRow => x !== null);
  // a session in a workspace is read only by who may enter that workspace, like every other call on it; one the caller may not enter is answered as if there were no such terminal
  // agents.get is asked once per agent for the whole poll; an agent that could not be read just now keeps its row as last recorded rather than vanishing for one poll
  const facts: Facts = new Map();
  const known: SessionRow[] = [];
  const kept: SessionRow[] = [];
  for (const x of rows0) {
    const may = await mayRead(ctx, x, facts);
    // a terminal on an agent's computer outside the caller's own place gives nothing at all; elsewhere someone else's own terminal shows that it is there and its state, never its last line or last command
    if (x.host === "agent_computer" && may === "yes" && (!ownerOk(ctx, x) || (await foreign(ctx, x, facts)))) continue;
    if (may === "yes" && ownerOk(ctx, x)) known.push(x);
    else if (may === "yes" || may === "unknown") kept.push(x);
  }
  const host = boundHost();
  let seen = new Map<string, { state: TermState; lastLine?: string; exitCode: number | null }>();
  if (host && known.length > 0) {
    for (const x of known) if (x.closedAt === undefined) await adoptOn(ctx, host, x, facts).catch(() => undefined);
    try {
      seen = new Map(
        (await host.status(known.filter((x) => x.closedAt === undefined).map((x) => x.terminalId))).map((r) => [
          r.terminalId,
          r,
        ]),
      );
    } catch (e) {
      ctx.log.warn("terminal: status failed", { reason: e instanceof Error ? e.message.slice(0, 120) : "unknown" });
    }
  }
  return {
    rows: known
      .map((x) => {
        const h = seen.get(x.terminalId);
        const state: TermState = x.closedAt !== undefined ? "exited" : (h?.state ?? x.state);
        // tmux does not know an exit code; a host that does says it, and one that does not leaves the last one Vyre recorded.
        const exitCode = h && h.exitCode !== null ? h.exitCode : x.exitCode;
        // a run of this process is queued or running in the tab: its row is that run's to set, not a poll's (tmux reads a builtin loop as the idle shell) (review S3)
        if (h && !queues.has(x.terminalId) && (h.state !== x.state || exitCode !== x.exitCode))
          ctx.db.run(
            "UPDATE terminal_sessions SET state = ?, exit_code = ? WHERE terminal_id = ?",
            h.state,
            exitCode,
            x.terminalId,
          );
        // a terminal that ended (the person typed exit) holds nobody: the keyboard is released with it
        if (h?.state === "exited" && x.heldBy !== undefined) dropHold(ctx.db, x.terminalId);
        const last = h?.lastLine === undefined ? undefined : clean(scopeOf(x), h.lastLine);
        const cmd = commandsOf(ctx.db, x.terminalId, 1)[0]?.command;
        const lastCommand = cmd === undefined ? undefined : clean(scopeOf(x), cmd).trim().slice(0, 200);
        return {
          terminalId: x.terminalId,
          state,
          ...(last === undefined ? {} : { lastLine: last }),
          ...(lastCommand ? { lastCommand } : {}),
          exitCode,
        };
      })
      .concat(
        kept.map((x) => ({
          terminalId: x.terminalId,
          state: x.closedAt !== undefined ? ("exited" as TermState) : x.state,
          exitCode: x.exitCode,
        })),
      )
      .sort((p, q) => input.terminalIds.indexOf(p.terminalId) - input.terminalIds.indexOf(q.terminalId)),
  };
}

export async function read(ctx: TermCtx, input: { terminalId: string; lines?: number; since?: number }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, live(ctx, input.terminalId), undefined, "look");
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  try {
    const r = await (
      await hostFor(ctx, x)
    ).read(input.terminalId, {
      lines: input.lines ?? REPLAY_LINES,
      ...(input.since === undefined ? {} : { since: input.since }),
    });
    return { text: clean(scopeOf(x), r.text), next: r.next };
  } catch (e) {
    return unexpected(ctx, "read the screen", e);
  }
}

export async function attach(ctx: TermCtx, input: { terminalId: string }) {
  ensure(ctx.db);
  const x = await needScreen(ctx, live(ctx, input.terminalId));
  let replay: string;
  try {
    replay = clean(scopeOf(x), (await (await hostFor(ctx, x)).read(input.terminalId, { lines: REPLAY_LINES })).text);
  } catch (e) {
    return unexpected(ctx, "attach", e);
  }
  const { ticket, expiresAt } = await newTicket(ctx, input.terminalId);
  return { ticket, expiresAt, replay };
}

/**
 * The address and ticket of the live stream of a session's screen (host/src/routes/terminal-stream.ts): the same access as attach, the same one-use ticket, but the ticket is sent as the first message of the
 * WebSocket and not in its address (an address is logged and kept in history), and what comes down are numbered screen changes (watch.ts), not the whole screen every few hundred milliseconds.
 */
export async function stream(ctx: TermCtx, input: { terminalId: string }) {
  ensure(ctx.db);
  const x = await needScreen(ctx, live(ctx, input.terminalId), "look");
  const host = await hostFor(ctx, x);
  if (!host.capture || !host.stream)
    raise(ctx, "validation.precondition_failed", "This terminal draws lines, not a screen.", { reason: "no_screen" });
  const { ticket, expiresAt } = await newTicket(ctx, input.terminalId);
  return { ws: `/terminals/${x.terminalId}/ws`, ticket, expiresAt };
}

// ---- the keyboard ---------------------------------------------------------------------------------------------------------------------------------------

/**
 * A person's own terminal is theirs alone: one on the Space's server or a device, or their own tab in an agent's computer. Nobody else types into it, takes its keyboard, reads its screen or closes it, a manager
 * and the agent included (they still see that it is there and who is typing, in the list). A terminal of the agent's own (opened by the agent) is entered by whoever may enter the agent's computer, as before.
 */
/** A terminal the agent itself works in: opened by the agent or a helper, the agent's named session, or an old row (before tab records) owned by an agent id. */
const isAgentsOwn = (x: SessionRow): boolean =>
  x.by?.kind === "agent" || x.by?.kind === "helper" || x.name === AGENT_SESSION || x.owner.startsWith("agt_");

/** Is this terminal one the caller may use as its own (or an agent's own that the workspace rules decide)? A terminal with no recorded opener is nobody's: refused to every person. */
function ownerOk(ctx: TermCtx, x: SessionRow): boolean {
  // an agent's own terminal: opened by the agent, a helper, the agent's named session, or (an old row, before tab records) owned by an agent id. A person enters it as its owner or as one who manages the
  // agent; a person who only uses the agent has a place of their own and no more (an agent working for them is held to that by needOwnPlace)
  if (x.host === "agent_computer" && isAgentsOwn(x)) {
    if (ctx.principal.kind !== "person" || x.owner === actorOf(ctx) || x.agentId === undefined) return true;
    return ctx.authorize({ perm: null, level: "manage" }, { type: "agent", id: x.agentId }).effect === "allow";
  }
  if (isTrustedService(ctx.principal)) return true;
  return x.owner !== "" && x.owner === actorOf(ctx);
}
function needOwnTerminal(ctx: TermCtx, x: SessionRow): void {
  if (ownerOk(ctx, x)) return;
  raise(
    ctx,
    "permission.role_lacks_permission",
    "That terminal is someone else's. Only the person who opened it can use it.",
    {
      reason: "terminal_not_yours",
    },
  );
}

/**
 * A terminal in a person's own place on a shared agent's computer (their own Unix user) takes keys, commands, reads and the keyboard from that person alone, or from an agent acting for them, whoever else
 * may watch it or manage the agent: what is typed there runs as them and reads what is theirs, and a terminal opened by an agent's turn for them is still theirs. A hold on the keyboard never widens
 * this (F30, lead 14 Nov: an agent acts for the asker of the call and holds nothing of anyone else's). Fails closed: if who owns the agent cannot be read, nothing is done.
 */
export const OTHERS_PLACE = "That terminal is in someone else's own space on this computer. Only they can use it.";
async function needOwnPlace(ctx: TermCtx, x: SessionRow): Promise<void> {
  if (x.host !== "agent_computer" || x.agentId === undefined) return;
  const me = actorOf(ctx);
  const refuse = (): never =>
    raise(ctx, "permission.role_lacks_permission", OTHERS_PLACE, { reason: "others_place", terminalId: x.terminalId });
  const place = await askerPlaceFor(ctx, x.agentId, x.owner);
  if (place !== undefined) {
    if (me !== x.owner) refuse();
    return;
  }
  // a terminal in no one's place is in the agent's own home: its owner enters it, and so does an agent acting for nobody. A person who uses the agent from a place of their own, whatever they manage, is shown
  // that terminal as "someone else's" (foreign() above) and is refused every call that would enter it, with the reason not_yours (owner decision, 27 Nov 2026, the wall of 15 Nov, F30). An admin who needs to step in
  // stops or restarts the agent's computer from the Console, which stays available.
  if (x.owner === me) return;
  const mine = await askerPlaceFor(ctx, x.agentId, me);
  if (mine === undefined) return;
  // an agent working for such a person is told, as before, that it is not in their place
  if (ctx.principal.kind === "agent") refuse();
  raise(
    ctx,
    "permission.role_lacks_permission",
    "That is the agent's own terminal. Only its owner can use it; to step in, stop or restart the agent's computer from the Console.",
    { reason: "not_yours", terminalId: x.terminalId },
  );
}

/**
 * The shared folder of this chat on the agent's computer, opened to the person whose turn it is and linked as `~/chat` in their place. Made once a minute per person and chat, and never makes a command
 * fail: a convenience, not a wall (what a person may reach is the file system's ACLs).
 */
const regranted = new Map<string, number>();
/** How long what reaches a person is trusted before a command sets it again. */
export const REGRANT_MS = 5000;
async function regrant(ctx: TermCtx, agentId: string, place: AskerPlace): Promise<void> {
  const set = boundPlaceGrant();
  if (set === null) return;
  const key = `${agentId}\u0000${place.person}`;
  const at = ctx.now();
  if ((regranted.get(key) ?? 0) > at - REGRANT_MS) return;
  try {
    await set(agentId, place);
    regranted.set(key, at);
  } catch (e) {
    regranted.delete(key);
    raise(
      ctx,
      "provider.unavailable",
      e instanceof Error && e.message.startsWith("What this person")
        ? e.message
        : "What you may reach on this computer could not be set just now. Try again.",
      { reason: "grant_failed" },
    );
  }
}
const chatMade = new Map<string, number>();
const chatRoots = new Map<string, string>();
/** The chat a turn's thread belongs to: a reply thread in a channel, and a helper's thread, climb to the chat they hang from, so everyone who works in that chat shares one folder. */
async function chatRoot(ctx: TermCtx, thread: string): Promise<string> {
  const known = chatRoots.get(thread);
  if (known !== undefined) return known;
  let at = thread;
  type Th = { kind?: string; parentThreadId?: string };
  for (let i = 0; i < MAX_HOPS && ctx.call !== undefined; i++) {
    let t: Th | undefined;
    try {
      t = ((await ctx.call("threads.get", { threadId: at })) as { thread?: Th } | undefined)?.thread;
    } catch {
      break;
    }
    if (t === undefined || (t.kind !== "thread" && t.kind !== "helper") || t.parentThreadId === undefined) break;
    at = t.parentThreadId;
  }
  chatRoots.set(thread, at);
  return at;
}
async function ensureChatFolder(ctx: TermCtx, agentId: string, person: string, turnThread: string): Promise<void> {
  const make = boundChatFolder();
  if (make === null) return;
  const thread = await chatRoot(ctx, turnThread);
  const key = `${agentId}\u0000${person}\u0000${thread}`;
  const at = ctx.now();
  if ((chatMade.get(key) ?? 0) > at - 60_000) return;
  try {
    await make(agentId, thread, await askerPlaceFor(ctx, agentId, person));
    chatMade.set(key, at);
    ctx.db.run(
      "INSERT INTO terminal_chat_folders (agent_id, thread) VALUES (?, ?) ON CONFLICT (agent_id, thread) DO NOTHING",
      agentId,
      thread,
    );
  } catch (e) {
    ctx.log.warn("terminal: the chat's shared folder could not be made", {
      reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
    });
  }
}

/** The variables a person's place sets or that point the shell, tmux, ssh or git at another place (also the ones a shell reads before a command: BASH_ENV, PROMPT_COMMAND and the like). */
const PLACE_ENV =
  /^(HOME|HISTFILE|HISTSIZE|XDG_.*|TMPDIR|TMUX.*|GIT_SSH.*|GIT_CONFIG.*|SSH_.*|GNUPGHOME|PATH|LD_.*|SHELL|USER|LOGNAME|BASH_ENV|ENV|PROMPT_COMMAND|BASH_FUNC_.*|IFS|CDPATH)$/;

/** Is this a terminal in an agent's computer that a manager of the agent may close because the person who opened it is no longer an active member of the Space? */
async function orphanClosable(ctx: TermCtx, x: SessionRow): Promise<boolean> {
  if (x.host !== "agent_computer" || x.agentId === undefined || x.owner === "" || ctx.call === undefined) return false;
  if (ctx.authorize({ perm: null, level: "manage" }, { type: "agent", id: x.agentId }).effect !== "allow") return false;
  try {
    const got = (await ctx.call("access.principals.get", { principal: { kind: "person", id: x.owner } })) as {
      principal?: { status?: string };
    } | null;
    const status = got?.principal?.status;
    return typeof status === "string" && status !== "active";
  } catch {
    return false;
  }
}

/** What the agent, or anyone else who is not the holder, is told while a person has the keyboard. */
export const KEYBOARD_HELD =
  "A person is typing in this computer's terminal. Your commands are refused until they hand it back; try again in a minute. If nobody types for 15 minutes it comes back to you by itself.";

/** Is the caller the person at this terminal's keyboard? An agent never is, even one acting for the holder. */
function isHolder(ctx: TermCtx, terminalId: string): boolean {
  if (ctx.principal.kind === "agent") return false;
  return holderOf(ctx.db, terminalId, ctx.now()) === actorOf(ctx);
}

/**
 * A terminal a person holds takes input, commands, Ctrl-C, rename, resize and close from that person alone: anyone else, the agent included, is refused with one plain sentence. While a person holds any terminal
 * of an agent's workspace, that agent's commands wait in every tab of it. The holder's own use keeps the hold in use. (A terminal nobody holds takes input as before: the pane and the sheet make the take a
 * deliberate press, the server only guards what is held.)
 */
function needKeyboard(ctx: TermCtx, x: SessionRow): void {
  const now = ctx.now();
  const h = holderOf(ctx.db, x.terminalId, now);
  if (h !== null) {
    if (isHolder(ctx, x.terminalId)) {
      touchHold(ctx.db, x.terminalId, h, now);
      return;
    }
    raise(ctx, "validation.precondition_failed", KEYBOARD_HELD, { reason: "keyboard_held", terminalId: x.terminalId });
  }
  if (
    ctx.principal.kind === "agent" &&
    x.agentId !== undefined &&
    workspaceHolder(ctx.db, x.agentId, now, x.owner) !== null
  )
    raise(ctx, "validation.precondition_failed", KEYBOARD_HELD, { reason: "keyboard_held", terminalId: x.terminalId });
}

/** May this caller take the keyboard from another person: the person whose terminal it is, or someone who manages the agent whose computer it is. */
function mayTakeFromOther(ctx: TermCtx, x: SessionRow): boolean {
  if (x.owner === actorOf(ctx)) return true;
  return (
    x.agentId !== undefined &&
    ctx.authorize({ perm: null, level: "manage" }, { type: "agent", id: x.agentId }).effect === "allow"
  );
}

// the one switch (takeOverOn) lives in projections.ts: with it off nothing reads as held either
export { takeOverOn };
const TAKE_OVER_OFF = "Typing here is not available yet.";
function needTakeOver(ctx: TermCtx): void {
  // every kind of caller is refused, not a listed few: a kind added later is refused by default. It is the first thing each of the three does, before any lookup, host call, hold or event.
  if (!takeOverOn()) raise(ctx, "permission.no_grant", TAKE_OVER_OFF, { reason: "take_over_off" });
}

/** When someone other than the agent's owner takes or hands back the keyboard of an agent's terminal, the event names the agent and its owner, so the owner is told in their chat. */
async function ownerNote(
  ctx: TermCtx,
  x: SessionRow,
  me: string,
): Promise<{ agentId?: string; agentName?: string; agentOwner?: string }> {
  if (x.agentId === undefined || ctx.call === undefined) return {};
  const got = await lookup(ctx, x.agentId);
  const owner = got.agent?.ownerId;
  if (owner === undefined || owner === me) return {};
  return { agentId: x.agentId, agentName: got.agent?.name ?? "the agent", agentOwner: owner };
}

export async function takeOver(ctx: TermCtx, input: { terminalId: string }) {
  ensure(ctx.db);
  needTakeOver(ctx);
  if (ctx.principal.kind === "agent")
    raise(ctx, "permission.no_grant", "An agent types in its own terminal; taking the keyboard is for people.");
  const x = await needAccess(ctx, live(ctx, input.terminalId));
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  const me = actorOf(ctx);
  const h = holderOf(ctx.db, x.terminalId, ctx.now());
  if (h !== null && h !== me && !mayTakeFromOther(ctx, x))
    raise(
      ctx,
      "permission.role_lacks_permission",
      "Someone else has the keyboard. Only the owner of the terminal or an admin can take it from them.",
      {
        reason: "keyboard_held",
      },
    );
  if (h !== me) {
    setHold(ctx.db, x.terminalId, me, ctx.now());
    ctx.emit(
      "terminal.taken",
      x.terminalId,
      {
        terminalId: x.terminalId,
        by: me,
        ...(h === null ? {} : { from: h }),
        ...(await ownerNote(ctx, x, me)),
      },
      emitOpts(ctx, x.terminalId),
    );
  } else touchHold(ctx.db, x.terminalId, me, ctx.now());
  // the take-over's lease and the number of the next batch of keys: a screen that reloads while it holds the keyboard asks again and carries on from here
  const { lease, nextSeq } = leaseOf(ctx.db, x.terminalId, ctx.now());
  return { terminal: terminalRow({ ...x, heldBy: me }), lease, nextSeq };
}

export async function giveBack(ctx: TermCtx, input: { terminalId: string }) {
  ensure(ctx.db);
  needTakeOver(ctx);
  const x = await needAccess(ctx, live(ctx, input.terminalId));
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  const h = holderOf(ctx.db, x.terminalId, ctx.now());
  if (h === null) return { terminal: terminalRow(x) };
  // a person has the keyboard and keeps it until they hand it back: an agent never does it for them, not even one acting for the holder
  if (ctx.principal.kind === "agent")
    raise(ctx, "permission.role_lacks_permission", KEYBOARD_HELD, { reason: "keyboard_held" });
  const me = actorOf(ctx);
  if (h !== me && !mayTakeFromOther(ctx, x))
    raise(
      ctx,
      "permission.role_lacks_permission",
      "Someone else has the keyboard. Only they, the owner of the terminal or an admin can hand it back.",
      {
        reason: "keyboard_held",
      },
    );
  dropHold(ctx.db, x.terminalId);
  ctx.emit(
    "terminal.given_back",
    x.terminalId,
    {
      terminalId: x.terminalId,
      by: me ?? "agent",
      ...(me === undefined ? {} : await ownerNote(ctx, x, me)),
    },
    emitOpts(ctx, x.terminalId),
  );
  const { heldBy: _gone, ...rest } = x;
  void _gone;
  return { terminal: terminalRow(rest) };
}

// ---- acting in a session ------------------------------------------------------------------------------------------------------------------------------

export async function rename(ctx: TermCtx, input: { terminalId: string; name: string }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, live(ctx, input.terminalId));
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  needKeyboard(ctx, x);
  const name = input.name.trim();
  if (name === "" || name.length > 80)
    raise(ctx, "validation.bad_input", "Give the session a name of up to 80 characters.");
  ctx.db.run("UPDATE terminal_sessions SET name = ?, named = 1 WHERE terminal_id = ?", name, x.terminalId);
  ctx.emit("terminal.renamed", x.terminalId, { terminalId: x.terminalId, name }, emitOpts(ctx, x.terminalId));
  return { terminal: terminalRow({ ...x, name, named: true }) };
}

export async function close(ctx: TermCtx, input: { terminalId: string }) {
  ensure(ctx.db);
  const x = sessionBy(ctx.db, input.terminalId);
  if (!x) raise(ctx, "validation.not_found", "There is no such terminal.", { terminalId: input.terminalId });
  if (x.closedAt !== undefined) return { closed: true };
  await needAccess(ctx, x, undefined, "close");
  // a manager may CLOSE (never read or type into) a terminal whose opener is no longer an active member: a way to clean up
  if (!ownerOk(ctx, x) && !(await orphanClosable(ctx, x))) needOwnTerminal(ctx, x);
  needKeyboard(ctx, fresh(ctx, x));
  // The tmux session is killed when the machine can be reached; if it cannot, the row is still closed so the person is not stuck with a session they cannot see.
  const host = boundHost();
  if (host) {
    try {
      await adoptOn(ctx, host, x);
      await host.close(x.terminalId);
    } catch (e) {
      ctx.log.warn("terminal: could not kill the session", {
        reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
      });
    }
  }
  dropHold(ctx.db, x.terminalId);
  ctx.db.run(
    "UPDATE terminal_sessions SET closed_at = ?, state = 'exited' WHERE terminal_id = ?",
    ctx.now(),
    x.terminalId,
  );
  forgetSecrets(scopeOf(x));
  ctx.emit(
    "terminal.closed",
    x.terminalId,
    { terminalId: x.terminalId, by: actorOf(ctx) },
    emitOpts(ctx, x.terminalId),
  );
  return { closed: true };
}

export async function input(ctx: TermCtx, a: { terminalId: string; data: string }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, live(ctx, a.terminalId));
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  if (a.data === "") raise(ctx, "validation.bad_input", "There is nothing to send.");
  needKeyboard(ctx, x);
  // an agent's keystrokes get the same friendly words as its commands (a person typing in their own tab is free); the wall is the Unix user of the session, not these words
  if (ctx.principal.kind === "agent" && x.host === "agent_computer" && x.agentId !== undefined) {
    const place = await askerPlaceFor(ctx, x.agentId, actorOf(ctx));
    if (place !== undefined) await keepOut(ctx, place, x.agentId, [a.data]);
  }
  const send = async (): Promise<void> => (await hostFor(ctx, x)).input(a.terminalId, a.data);
  try {
    if (ctx.principal.kind === "agent") await agentTypes(ctx, a.terminalId, a.data, send, async () => (await hostFor(ctx, x)).folder?.(a.terminalId));
    else {
      personTyped(ctx.db, a.terminalId, /[\r\n\x03]$/.test(a.data));
      await send();
    }
  } catch (e) {
    if (e && typeof e === "object" && "error" in e) throw e; // already a shaped error (held for a yes, refused, or the computer could not be opened)
    return unexpected(ctx, "take that input", e);
  }
  touch(ctx.db, a.terminalId, ctx.now());
  tabUsed(ctx, a.terminalId);
  return { ok: true };
}

/** A screen with its text changed: when rows were taken out (the run's typed line, hidden) the screen keeps its height and the cursor, which sits below them, moves up by as many. */
export function screenOf<T extends { text: string; cursor: { x: number; y: number } | null }>(r: T, text: string): T {
  const before = r.text.split("\n").length;
  const after = text.split("\n").length;
  if (after >= before) return { ...r, text };
  const k = before - after;
  return {
    ...r,
    text: text + "\n".repeat(k),
    cursor: r.cursor === null ? null : { x: r.cursor.x, y: Math.max(0, r.cursor.y - k) },
  };
}

export async function capture(ctx: TermCtx, input: { terminalId: string; lines?: number }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, live(ctx, input.terminalId), undefined, "look");
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  const host = await hostFor(ctx, x);
  if (!host.capture)
    raise(ctx, "validation.precondition_failed", "This terminal draws lines, not a screen.", { reason: "no_screen" });
  try {
    const r = await host.capture(input.terminalId, { lines: input.lines ?? 2000 });
    // the screen has its colours; a Vault value filled into a command is removed from it as from every other reading
    return screenOf(r, clean(scopeOf(x), r.text));
  } catch (e) {
    return unexpected(ctx, "draw the screen", e);
  }
}

/** The most characters one batch of keys holds. */
const MAX_KEYS_CHARS = 100_000;
/**
 * A keyed hash (HMAC, a secret made when the process starts and never written anywhere) of each batch's text, per live lease, in memory only: a repeat of a batch number with other keys is refused in plain words
 * instead of being answered as if it were the first. Nothing of it reaches a file; after a restart a lease is new anyway.
 */
const TYPED_SECRET = randomHex(32);
const typedHash = (keys: unknown): string => hmac(TYPED_SECRET, JSON.stringify(keys));
const BATCH_KEEP_MS = 10 * 60_000;
/** A batch that has been "being sent" this long was lost with the process that was sending it: it is answered as not known to have arrived, and never sent again. */
const SENDING_STALE_MS = 15_000;
/** One chain per terminal: batches reach tmux in the order their numbers say, even when two arrive together. */
const sendOrder = new Map<string, Promise<void>>();

interface Stored {
  ok: boolean;
  code?: string;
  message?: string;
  screen?: unknown;
}
function refuse(ctx: TermCtx, message: string, reason: string, terminalId: string): never {
  return raise(ctx, "validation.precondition_failed", message, { reason, terminalId });
}
const raiseStored = (ctx: TermCtx, st: Stored): never =>
  raise(ctx, (st.code ?? "internal.unexpected") as ErrorCode, st.message ?? "The terminal could not take those keys.");

/**
 * Keys as a person presses them (text, a named key, a paste), raw through the terminal's own keyboard, for the person who holds it. Each batch carries the take-over's `lease`, its number `seq` in that take-over and
 * the sender's `idempotencyKey`, and is applied AT MOST ONCE and IN ORDER: a repeat of a batch (the app retries a call whose answer was lost; a reconnect replays) gets the first answer back and types nothing; a batch
 * that skips a number, or belongs to a take-over that is over, is refused in plain words and types nothing. Only the holder types: nobody else, and nobody once the keyboard is handed back. The number is spent
 * before tmux is touched, so a batch that failed half way is never sent again by Vyre. What is typed is never stored or logged by Vyre (a program may be asking for a password); the call itself is audited as the
 * person's.
 */
export async function keys(
  ctx: TermCtx,
  input: {
    terminalId: string;
    lease: string;
    seq: number;
    idempotencyKey?: string;
    capture?: boolean;
    keys: Array<{ text?: string; key?: string; paste?: string }>;
  },
) {
  ensure(ctx.db);
  needTakeOver(ctx);
  const x = await needAccess(ctx, live(ctx, input.terminalId));
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  // from here to the written-down batch nothing is awaited: two calls of the same batch cannot both pass
  const now = ctx.now();
  const me = actorOf(ctx);
  const tid = x.terminalId;
  // an agent never types, not even for the person who holds the keyboard, and not to read a repeat's answer
  if (ctx.principal.kind === "agent")
    refuse(ctx, "You do not have the keyboard here. Take it over to type.", "not_holder", tid);
  // 1 a repeat of a batch this person already sent in this take-over: the first answer, nothing typed
  const key = input.idempotencyKey ?? `seq:${input.seq}`;
  const seen = (
    ctx.db.all(
      "SELECT seq, person_id, state, answer, at FROM terminal_key_batch WHERE terminal_id = ? AND lease = ? AND batch_key = ?",
      tid,
      input.lease,
      key,
    ) as Array<Record<string, unknown>>
  )[0];
  if (seen !== undefined) {
    if (String(seen["person_id"]) !== me || Number(seen["seq"]) !== input.seq)
      refuse(ctx, "Those keys do not belong to this take-over.", "batch_not_yours", tid);
    const first = typedHashes.get(tid)?.get(`${input.lease}:${input.seq}`);
    if (first !== undefined && first !== typedHash(input.keys))
      refuse(ctx, "That batch number was already used for other keys. Nothing new was typed.", "keys_differ", tid);
    if (seen["state"] === "sending") {
      if (now - Number(seen["at"]) < SENDING_STALE_MS)
        refuse(ctx, "Those keys are still being sent.", "in_flight", tid);
      const lost: Stored = { ok: false, code: "internal.unexpected", message: "Those keys may not have arrived." };
      ctx.db.run(
        "UPDATE terminal_key_batch SET state = 'failed', answer = ? WHERE terminal_id = ? AND lease = ? AND seq = ?",
        JSON.stringify(lost),
        tid,
        input.lease,
        input.seq,
      );
      return raiseStored(ctx, lost);
    }
    const st = JSON.parse(String(seen["answer"])) as Stored;
    if (!st.ok) return raiseStored(ctx, st);
    return { ok: true };
  }
  // 2 only the holder of the take-over in force types; someone else holding it refuses with who, nobody holding says so
  needKeyboard(ctx, x);
  if (holderOf(ctx.db, tid, now) !== me)
    refuse(ctx, "You do not have the keyboard here. Take it over to type.", "not_holder", tid);
  // a take-over made before leases existed has none: its holder takes it again (a read here, so a refused call writes nothing)
  const cur = peekLease(ctx.db, tid);
  if (cur === null || input.lease !== cur.lease)
    refuse(ctx, "Your take-over of this terminal is over. Take the keyboard again to type.", "lease_old", tid);
  if (input.seq < cur.nextSeq) refuse(ctx, "Those keys were already sent.", "seq_used", tid);
  if (input.seq > cur.nextSeq)
    refuse(ctx, "Some keys before these did not arrive. Take the keyboard again to type.", "seq_gap", tid);
  // 3 the keys themselves; a batch that is too big is refused in plain words before its number is spent
  const size = input.keys.reduce((n, k) => n + (k.text ?? k.paste ?? k.key ?? "").length, 0);
  if (size > MAX_KEYS_CHARS)
    raise(ctx, "validation.bad_input", "That is too much to type at once. Paste a smaller piece.", {
      reason: "keys_too_big",
    });
  const list: KeyPress[] = [];
  for (const k of input.keys) {
    const set = [k.text, k.key, k.paste].filter((v) => v !== undefined).length;
    if (set !== 1) raise(ctx, "validation.bad_input", "Each key is text, a named key or a paste, one of the three.");
    list.push(
      k.text !== undefined ? { text: k.text } : k.key !== undefined ? { key: k.key } : { paste: k.paste as string },
    );
  }
  // 4 the number is spent and the batch written down BEFORE tmux is touched: from here a repeat can only be answered, never sent again
  ctx.db.run("DELETE FROM terminal_key_batch WHERE at < ?", now - BATCH_KEEP_MS);
  ctx.db.run(
    "INSERT INTO terminal_key_batch (terminal_id, lease, seq, batch_key, person_id, state, answer, at) VALUES (?, ?, ?, ?, ?, 'sending', NULL, ?)",
    tid,
    input.lease,
    input.seq,
    key,
    me,
    now,
  );
  ctx.db.run("UPDATE terminal_lease SET next_seq = ? WHERE terminal_id = ?", input.seq + 1, tid);
  const mineHashes = typedHashes.get(tid) ?? new Map<string, string>();
  mineHashes.set(`${input.lease}:${input.seq}`, typedHash(input.keys));
  typedHashes.set(tid, mineHashes);
  const settle = (st: Stored): void => {
    ctx.db.run(
      "UPDATE terminal_key_batch SET state = ?, answer = ? WHERE terminal_id = ? AND lease = ? AND seq = ?",
      st.ok ? "done" : "failed",
      JSON.stringify(st),
      tid,
      input.lease,
      input.seq,
    );
  };
  let host: TerminalHost;
  try {
    host = await hostFor(ctx, x);
  } catch (e) {
    settle({ ok: false, code: "internal.unexpected", message: "The terminal could not take those keys." });
    throw e;
  }
  if (!host.keys) {
    const st: Stored = {
      ok: false,
      code: "validation.precondition_failed",
      message: "This terminal takes lines, not keys.",
    };
    settle(st);
    return raiseStored(ctx, st);
  }
  const before = sendOrder.get(tid) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const mine = new Promise<void>((r) => (release = r));
  const chain = before.then(() => mine);
  sendOrder.set(tid, chain);
  await before;
  try {
    try {
      await host.keys(tid, list);
    } catch (e) {
      const bad = (e as { code?: unknown } | null)?.code === "bad_input";
      const st: Stored = bad
        ? { ok: false, code: "validation.bad_input", message: "That key is not one a terminal takes." }
        : { ok: false, code: "internal.unexpected", message: "The terminal could not take those keys." };
      settle(st);
      if (!bad)
        ctx.log.warn("terminal: take those keys failed", {
          reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
        });
      return raiseStored(ctx, st);
    }
    const last = list[list.length - 1];
    personTyped(ctx.db, tid, last !== undefined && "key" in last && (last.key === "Enter" || last.key === "C-c"));
    touch(ctx.db, tid, ctx.now());
    touchHold(ctx.db, tid, me, ctx.now());
    if (input.capture !== true || !host.capture) {
      settle({ ok: true });
      return { ok: true };
    }
    // the screen a moment after the keys landed, in the same answer: a key shows in one round trip (tmux has drawn it in a few milliseconds)
    await new Promise<void>((r) => setTimeout(r, SETTLE_MS));
    try {
      const r = await host.capture(tid, { lines: 2000 });
      // the record of the batch never holds the screen (a pasted token, `cat .env`): a repeat answers ok and the app reads the screen again
      settle({ ok: true });
      return { ok: true, screen: screenOf(r, clean(scopeOf(x), r.text)) };
    } catch {
      settle({ ok: true });
      return { ok: true };
    }
  } finally {
    release();
    if (sendOrder.get(tid) === chain) sendOrder.delete(tid);
  }
}

export async function interrupt(ctx: TermCtx, a: { terminalId: string }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, live(ctx, a.terminalId), undefined, "look");
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  needKeyboard(ctx, x);
  try {
    await (await hostFor(ctx, x)).interrupt(a.terminalId);
  } catch (e) {
    return unexpected(ctx, "interrupt", e);
  }
  lineCleared(ctx.db, a.terminalId);
  touch(ctx.db, a.terminalId, ctx.now());
  return { ok: true };
}

export async function resize(ctx: TermCtx, a: { terminalId: string; cols: number; rows: number }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, live(ctx, a.terminalId));
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  needKeyboard(ctx, x);
  try {
    await (await hostFor(ctx, x)).resize(a.terminalId, a.cols, a.rows);
  } catch (e) {
    return unexpected(ctx, "resize", e);
  }
  ctx.db.run("UPDATE terminal_sessions SET cols = ?, rows = ? WHERE terminal_id = ?", a.cols, a.rows, a.terminalId);
  return { ok: true };
}

// ---- run ------------------------------------------------------------------------------------------------------------------------------------------------

const WHERE: Readonly<Record<HostKind, Where>> = { agent_computer: "computer", space_server: "host", device: "device" };

interface RunInput {
  command: string;
  terminalId?: string;
  session?: string;
  host?: "agent_computer" | "device";
  agentId?: string;
  cwd?: string;
  timeoutSec?: number;
  env?: Record<string, string>;
  untilLine?: string;
}

interface RunTarget {
  host: HostKind;
  deviceId?: string;
}

const NO_COMPUTER =
  "There is no computer for this chat to run commands on here. Use your own shell in your work folder, or ask the person to run it with terminal_request.";

const OWN_COMPUTER =
  "This chat runs on the person's own computer, where Vyre has no terminal open yet. Use your own shell in your work folder there, or ask the person to run it with terminal_request.";

async function placeFor(ctx: TermCtx, person: string, agentId: string | undefined): Promise<TurnPlace | null> {
  const place = boundPlace();
  if (!place || agentId === undefined) return null;
  try {
    return await place({
      space: ctx.space,
      ...(ctx.thread === undefined ? {} : { threadId: ctx.thread }),
      agentId,
      person,
    });
  } catch (e) {
    ctx.log.warn("terminal: could not read where the turn runs", {
      reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
    });
    return null;
  }
}

/**
 * Where a command goes when the call names no terminal. An agent's commands go to its workspace, on the Space, whichever computer its turn runs on (owner, 6 Nov: every agent has a terminal, and a
 * person's attached Terminal tab sees the same tmux sessions). A host with no workspaces keeps the older rule (owner, 31 Oct): where the turn runs. In a Personal Space that is the person's computer the chat runs on, or the agent's own computer when the
 * turn runs there. A Team Space keeps the agent's computer first. The model is never asked for a device id, and a Space with no agent computer never falls back to one.
 */
async function targetForRun(
  ctx: TermCtx,
  a: RunInput,
  person: string,
  agentId: string | undefined,
): Promise<RunTarget> {
  if (a.host === "agent_computer") return { host: "agent_computer" };
  if (a.host !== "device" && agentId !== undefined && (await workspacesFor(agentId))) return { host: "agent_computer" };
  const p = await placeFor(ctx, person, agentId);
  // a chat that runs on the person's own computer has a computer to run commands on: the agent's own shell there. Vyre has no terminal open on it, and the answer says that, not that there is no computer
  const device = (): RunTarget =>
    p?.deviceId === undefined
      ? raise(ctx, "provider.unavailable", OWN_COMPUTER, { reason: "own_computer" })
      : { host: "device", deviceId: p.deviceId };
  // a person's own command, or an agent that said the person's computer: the computer the chat runs on
  if (a.host === "device" || agentId === undefined)
    return p?.deviceId === undefined ? { host: "device" } : { host: "device", deviceId: p.deviceId };
  if (p === null) {
    if (isTeam(ctx.space)) return { host: "agent_computer" }; // nothing says where the turn runs: a Team Space keeps its agent computer
    return raise(ctx, "provider.unavailable", NO_COMPUTER, { reason: "no_computer" });
  }
  if (p.team) {
    if (p.agentComputer) return { host: "agent_computer" };
    if (p.runsOn === "device") return device();
    return raise(
      ctx,
      "provider.unavailable",
      "You have no computer of your own in this Space. Use your own shell in your work folder, or ask the person to run it with terminal_request.",
      { reason: "no_computer" },
    );
  }
  if (p.agentComputer && (p.runsOn === "agent_computer" || p.runsOn === "server" || p.runsOn === "space"))
    return { host: "agent_computer" };
  if (p.runsOn === "server")
    return raise(
      ctx,
      "provider.unavailable",
      "This chat runs on one of the person's servers, where Vyre terminals are not open yet. Your own shell runs there: use it in your work folder.",
      { reason: "server" },
    );
  return device();
}

// What is true for each kind of Space (12 Nov, the browser's voice, lane f-desktop): a Personal Space runs on the person's own computer; a Team Space on its server, which is not the computer the person is on.
export const NO_WORKSPACE_PERSONAL =
  "Your agent runs commands on this computer for now. For a computer of its own, install Docker here or add a server in Console > Computers.";
/** What opening an agent's terminal says when no computer can run it now (lane f-wire's review, 12 Nov): the agent's name when the caller may see it, else "this agent". */
export function noComputerLine(name?: string): string {
  const whose = (name !== undefined && name.trim() !== "" ? name.trim() : "this agent") + "'s";
  return (
    "No computer can run " +
    whose +
    " commands right now. Turn on the computer it runs on, or add a computer with Docker in Settings, Computer."
  );
}
export const NO_WORKSPACE_NOW_PERSONAL = noComputerLine();
export const NO_WORKSPACE_TEAM =
  "No computer is set up for agents yet. An admin of this Space can add one in Console > Computers.";

/**
 * An agent's workspace as the Terminal tab shows it: asleep, running, waiting for room (with the line) or not made yet; where it is; the projects it has folders for; whether this person may attach, and why not
 * in a sentence. A Space with no machine for it says so in one plain line, and the agent's commands go where its turn runs.
 */
export async function workspace(ctx: TermCtx, input: { agentId: string }) {
  return { ...(await workspaceRead(ctx, input)), takeOver: takeOverOn() };
}

async function workspaceRead(ctx: TermCtx, input: { agentId: string }) {
  ensure(ctx.db);
  let may = await mayEnterWorkspace(ctx, input.agentId);
  // an admin who manages the agent and is not its owner is shown the computer only if the agent is shared with them (the whole Space, or by name): managing an agent is not reading its owner's terminals, and
  // this answers what terminal.get answers for them
  if (may && ctx.principal.kind === "person" && ctx.call !== undefined) {
    const me = actorOf(ctx);
    const got = await lookup(ctx, input.agentId);
    if (hasOwnPlace(got.agent, input.agentId, me)) {
      const cls = (await ctx.call("agents.share_class", { agentId: input.agentId }).catch(() => undefined)) as
        | { class?: string; people?: string[] }
        | undefined;
      may = cls !== undefined && (cls.class === "space" || (cls.people ?? []).includes(me));
    }
  }
  const cannot = "You do not have access to this agent's computer.";
  if (!may) return { state: "none" as const, canAttach: false, cannotAttach: cannot };
  const probe = boundWorkspaceStatus();
  const available = probe !== null && (await workspacesFor(input.agentId));
  if (!available)
    return {
      state: "unavailable" as const,
      canAttach: false,
      line: isTeam(ctx.space) ? NO_WORKSPACE_TEAM : NO_WORKSPACE_PERSONAL,
      cannotAttach: "There is no workspace to attach to.",
    };
  // Docker that does not answer is not a workspace that sleeps: say what would make it work, and offer nothing that cannot (owner walk, 12 Nov)
  const st = await (probe as NonNullable<typeof probe>)(input.agentId).catch(() => null);
  if (st === null)
    return {
      state: "unavailable" as const,
      canAttach: false,
      line: isTeam(ctx.space) ? NO_WORKSPACE_TEAM : NO_WORKSPACE_PERSONAL,
      cannotAttach: "There is no workspace to attach to.",
    };
  const own = (await askerPlaceFor(ctx, input.agentId, actorOf(ctx)).catch(() => undefined)) !== undefined;
  return {
    ...st,
    canAttach: st.state === "running" || st.state === "asleep" || st.state === "none",
    ...(own ? { ownPlace: true } : {}),
  };
}

/** The session an agent's commands go to when it names none: one per agent, person, host and computer, kept so "Open terminal" shows the same screen. */
async function sessionForRun(ctx: TermCtx, a: RunInput): Promise<SessionRow> {
  if (a.terminalId !== undefined) {
    // the capability is bound to the Space so that it can open the agent's own session; a session it names is checked here at Use, as the caller (an agent with the person it acts for)
    const x = live(ctx, a.terminalId);
    if (
      x.owner !== actorOf(ctx) &&
      ctx.authorize({ perm: "terminal.use", level: "use" }, { type: "terminal", id: x.terminalId }).effect !== "allow"
    ) {
      raise(ctx, "validation.not_found", "There is no such terminal.", { terminalId: a.terminalId });
    }
    const entered = await needAccess(ctx, x);
    needOwnTerminal(ctx, entered);
    await needOwnPlace(ctx, entered);
    return entered;
  }
  const owner = actorOf(ctx);
  let agentId = a.agentId ?? (ctx.principal.kind === "agent" ? ctx.principal.id : undefined);
  const { host, deviceId } = await targetForRun(ctx, a, owner, agentId);
  // a helper or crew member works in its parent's workspace, in a tab of its own labelled with its name
  let scope: WorkScope | undefined;
  if (host === "agent_computer" && ctx.principal.kind === "agent" && agentId === ctx.principal.id) {
    scope = await workScope(ctx, agentId);
    agentId = scope.agentId;
  }
  const tab = (a.session ?? "").trim().slice(0, 80) || (scope?.helper ? `helper: ${scope.helper.name}` : AGENT_SESSION);
  // A helper's tab is its own, so two helpers with one name never share a shell: a crew member (another agent) has one tab for itself across its helper chats, found by who it is, so a second
  // agent with the same name gets its own; a helper chat of the agent itself has one per helper chat, found by the chat, so two with the same title get two.
  const crew = scope?.helper !== undefined && scope.agentId !== ctx.principal.id;
  const own =
    scope?.helper === undefined
      ? ""
      : crew
        ? " AND t.kind = 'helper' AND t.actor = ?"
        : " AND t.kind = 'helper' AND t.actor = ? AND (t.thread_id IS ? OR t.thread_id = ?)";
  const ownArgs: unknown[] =
    scope?.helper === undefined
      ? []
      : crew
        ? [ctx.principal.id]
        : [ctx.principal.id, ctx.thread ?? null, ctx.thread ?? ""];
  const found = ctx.db.all(
    `${SESSION_SELECT} WHERE s.owner = ? AND s.host = ? AND s.name = ? AND s.closed_at IS NULL AND (s.agent_id IS ? OR s.agent_id = ?) AND (s.device_id IS ? OR s.device_id = ?)${own} ORDER BY s.created_at DESC LIMIT 1`,
    owner,
    host,
    tab,
    agentId ?? null,
    agentId ?? "",
    deviceId ?? null,
    deviceId ?? "",
    ...ownArgs,
  ) as Row[];
  const hit = found[0];
  if (hit) return needAccess(ctx, sessionOf(hit));
  // while a person holds any terminal of this workspace, the agent opens no new tab to get around the hold
  if (
    ctx.principal.kind === "agent" &&
    agentId !== undefined &&
    workspaceHolder(ctx.db, agentId, ctx.now(), owner) !== null
  )
    raise(ctx, "validation.precondition_failed", KEYBOARD_HELD, { reason: "keyboard_held" });
  const spec: OpenInput = {
    host,
    ...(agentId === undefined ? {} : { agentId }),
    ...(deviceId === undefined ? {} : { deviceId }),
    name: tab,
    named: a.session !== undefined && a.session.trim() !== "",
    by: await tabFor(ctx, scope),
    ...(a.cwd === undefined ? {} : { cwd: a.cwd }),
  };
  // The new tab is opened in a call of its own, which commits at once: its access resource (terminal/<id>) is registered in the commit of the call that opened it, and this call commits only
  // when its command ends (or never, when it is stopped or fails). Opened here, the owner could not read the tab while the agent's first command in it ran, nor ever after a stopped one
  // (release gate, 12 Nov: "The server shell is locked" for the Owner). Where no pipeline is around it (a test calling the handler), it is opened here as before.
  if (ctx.call) {
    // the call failing (a pipeline that refuses it, a host call not there) opens the tab here as before, rather than failing the command
    let r: { terminalId?: unknown } | undefined;
    try {
      r = (await ctx.call("host.hook.call.terminal.open_tab", { input: spec })) as { terminalId?: unknown } | undefined;
    } catch (e) {
      ctx.log.warn("terminal: the run's tab was opened in its own call's stead", {
        reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
      });
      r = undefined;
    }
    const row = typeof r?.terminalId === "string" ? sessionBy(ctx.db, r.terminalId) : null;
    if (row) return row;
  }
  return openSession(ctx, spec, unavailable(ctx));
}

/** The run's new tab, opened in its own call (sessionForRun): the same session terminal_run would have made, committed before its command runs. */
export async function openTabForRun(ctx: TermCtx, spec: OpenInput): Promise<{ terminalId: string }> {
  const row = await openSession(ctx, spec, unavailable(ctx));
  return { terminalId: row.terminalId };
}

/** The folder a yes is for, in words: the card shows this, and the yes counts only for it. */
const folderWords = (cwd: string | undefined): string =>
  cwd === undefined || cwd === "" ? "The home folder" : cwd.startsWith("/") || cwd.startsWith("~") ? cwd : `${cwd}, inside the home folder`;

export async function run(ctx: TermCtx, a: RunInput) {
  ensure(ctx.db);
  const command = a.command.trim();
  if (command === "") raise(ctx, "validation.bad_input", "There is no command to run.");
  if (command.length > MAX_COMMAND_CHARS) raise(ctx, "validation.bad_input", "That command is too long.");
  const owner = actorOf(ctx);
  const rules = rulesOf(ctx.db, owner);
  const VALUE_RULE_MS = 24 * 60 * 60_000;
  const v = judge(rules, command);
  // A rule that lets an agent's command carry a Vault value is good for a day from when the person last saved their rules: a standing Allow for a key nothing can narrow (a database password) must not become a standing
  // hole. An Ask rule asks each time. (A rule stamped 0 is not a time: only a test writes one.)
  const stamps = rulesStamps(ctx.db, owner);
  const dayLeft = (t: number): boolean => t <= 0 || ctx.now() - t <= VALUE_RULE_MS;
  // every part of the command is allowed by an entry a person made or confirmed within the day
  const allowFresh = (): boolean =>
    segmentsOf(command).every((seg) =>
      rules.allow.some((e) => entryMatches(e, seg) && dayLeft(stamps.at[e] ?? stamps.updated)),
    );
  const ruleFresh = v.verdict === "ask" || (v.verdict === "allow" && allowFresh());
  const valueRuleWords =
    v.verdict === "allow"
      ? "Your Allow rule for this command was saved more than a day ago, and a command that uses a Vault value needs it saved again. Save your terminal rules again, then run it again."
      : "A command that uses a Vault value runs only when you have allowed that command. Add it to your Allow or Ask rules for the terminal, then run it again.";
  // Deny is a wall in every mode. Ask and Allow entries are read by the local prompt (the tool session's localPolicy, through judge()) before the call reaches here, so a command
  // that got this far was either allowed or answered yes by the person; running it again through a second prompt here would ask twice.
  if (v.verdict === "deny")
    raise(ctx, "permission.role_lacks_permission", "A rule of yours stops that command.", {
      reason: "deny_rule",
      rule: v.entry,
    });

  let s = await sessionForRun(ctx, a);
  needKeyboard(ctx, s);
  // the command would be typed onto the end of a line the agent left there, and the two were never judged together
  if (ctx.principal.kind === "agent" && lineOpen(ctx.db, s.terminalId))
    raise(ctx, "validation.precondition_failed", "A line is half typed in this terminal. Press Enter or Ctrl-C first.", { reason: "line_open", terminalId: s.terminalId });
  if (ctx.principal.kind === "agent" && changesKeys(command))
    raise(ctx, "validation.precondition_failed", KEYS_WORDS, { reason: "keys_changed", terminalId: s.terminalId });
  tabUsed(ctx, s.terminalId);
  // a person who uses a shared agent without owning it: the command and its folder may not name another person's folder (asker.ts)
  if (s.host === "agent_computer" && s.agentId !== undefined) {
    const place = await askerPlaceFor(ctx, s.agentId, owner);
    if (place !== undefined) await keepOut(ctx, place, s.agentId, [a.cwd, command]);
  }
  const host = await hostFor(ctx, s);
  // what reaches a person who works in their own place is set again when it is older than a few seconds, at every command, so a project they were taken off, or put on, is applied at their next command and
  // not at their next session (review of f-agentpc, 14 Nov, item 2). When it cannot be set the command does not run: a person is never left with more than they should have by a failure.
  if (s.host === "agent_computer" && s.agentId !== undefined) {
    const place = await askerPlaceFor(ctx, s.agentId, owner);
    if (place !== undefined) await regrant(ctx, s.agentId, place);
  }
  // the chat's shared folder (~/chat) is there for everyone who works in this chat, in their own place or the agent's home
  if (s.host === "agent_computer" && s.agentId !== undefined && ctx.thread !== undefined)
    await ensureChatFolder(ctx, s.agentId, owner, ctx.thread);
  const timeoutMs = (a.timeoutSec ?? DEFAULT_TIMEOUT_SEC) * 1000;
  // before anything is asked of a person or looked up: a setting's name is written into what runs, so it is a plain name or the command is refused
  if (Object.keys(a.env ?? {}).some((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)))
    raise(ctx, "validation.bad_input", "A setting sent with a command needs a plain name: letters, digits and underscores.");

  let scope = scopeOf(s);
  /** Every value looked up, so a change of tab keeps hiding them. */
  const known: Secret[] = [];
  const base: ValueSource | null = boundValues();
  // Each handle is asked for once per call, however many places name it (the Vault use is checked and recorded once). A value is remembered for the scope the moment it is known, so a person reading the
  // screen while the command runs never sees it.
  const asked = new Map<string, Promise<Lookup>>();
  /** What the Vault said about each handle of this call, with where its key may be sent (never the value). */
  const seen = new Map<
    string,
    {
      itemId: string;
      hosts: readonly string[];
      paths: readonly string[];
      methods: readonly string[];
      places: readonly string[];
    }
  >();
  const source: ValueSource = {
    lookup(handle, who): Promise<Lookup> {
      if (!base) return Promise.resolve({ kind: "unknown" });
      let p = asked.get(handle);
      if (!p) {
        p = base.lookup(handle, who).then((r) => {
          if (r.kind === "value") {
            known.push({ handle, itemId: r.itemId, value: r.value });
            rememberSecrets(scope, [{ handle, itemId: r.itemId, value: r.value }]);
            seen.set(handle, {
              itemId: r.itemId,
              hosts: r.allowedHosts ?? [],
              paths: r.allowedPaths ?? [],
              methods: r.allowedMethods ?? [],
              places: r.allowedPlaces ?? [],
            });
          }
          return r;
        });
        asked.set(handle, p);
      }
      return p;
    },
  };
  // The one command a person just said yes to (key-allow.ts): the yes is taken once, and only when this command really needs it. A yes to a card that said the agent gets the key covers either way.
  let yes: "direct" | "held" | null = null;
  // where the command runs, as the card says it and as the yes is given: a command with a yes is not typed into a terminal (yes-run.ts), so no folder means the home folder
  const at = {
    folder: folderWords(a.cwd),
    computer: s.host === "device" ? s.hostTitle : "The agent's computer",
    on: (s.host === "device" ? s.deviceId : s.agentId) ?? "",
  };
  const saidYes = (direct: boolean): boolean => {
    if (ctx.principal.kind !== "agent") return false;
    if (yes === "direct" || (yes === "held" && !direct)) return true;
    const take = (d: boolean): boolean =>
      takeYes(ctx.db, owner, ctx.principal.id, ctx.thread ?? "", { command, env: a.env, direct: d, ...at }, ctx.now());
    if (take(true)) yes = "direct";
    else if (!direct && take(false)) yes = "held";
    return yes === "direct" || (yes === "held" && !direct);
  };
  /** No rule and no yes: the person is asked (the call ends held, with their card). Where nobody can be asked, the refusal stands. */
  const needsYes = async (direct: boolean): Promise<void> => {
    if (saidYes(direct)) return;
    try {
      await ctx.call("terminal.key.allow", { command, ...(a.env ? { env: a.env } : {}), ...(direct ? { direct } : {}), ...at });
    } catch (e) {
      if ((e as { error?: { code?: unknown } } | null)?.error?.code === "permission.needs_approval") throw e;
    }
    raise(ctx, "permission.role_lacks_permission", valueRuleWords, { reason: "value_needs_rule" });
  };
  // a handle passed as the value of an environment variable of the call is filled as the value, never as a placeholder
  const envHandle = Object.values(a.env ?? {}).some((x) => new RegExp(HANDLE.source).test(x));
  // A command whose rules do not name it, from an agent, may not carry a value (below). That is known without asking the Vault to use anything: for each name in the command that is an item the caller may use, this
  // asks only whether it exists (no use is recorded), so a refused command leaves no use behind, and a hashtag that is no item is plain text. An item with allowed hosts needs a rule or a yes too, wherever it runs.
  if (base?.exists && ctx.principal.kind === "agent" && !ruleFresh) {
    const names = new Set<string>();
    for (const m of command.matchAll(new RegExp(HANDLE.source, "g"))) names.add(m[0]);
    for (const x of Object.values(a.env ?? {}))
      for (const m of x.matchAll(new RegExp(HANDLE.source, "g"))) names.add(m[0]);
    const known: { allowsHosts: boolean }[] = [];
    for (const handle of names) {
      const e = await base.exists(handle, {
        agentId: ctx.principal.id,
        asker: owner,
        where: WHERE[s.host],
        ...(s.agentId !== undefined ? { place: s.agentId } : {}),
      });
      if (e.exists) known.push(e);
    }
    if (known.length > 0) {
      const held = s.host === "agent_computer" && (await host.canEdge?.(s.terminalId).catch(() => false)) === true;
      await needsYes(envHandle || !held || known.some((e) => !e.allowsHosts));
    }
  }
  const where = WHERE[s.host];
  // the computer the value goes into is the workspace's agent's (a helper works in its parent's), which decides the team-agent rule (host/src/seams/team-vault.ts)
  // a session on a person's own computer names that computer (from the session row, which the agent does not set): the team-agent rule leaves a person's own shell alone
  const where_ = {
    ...(s.agentId !== undefined ? { place: s.agentId } : {}),
    ...(s.host === "device" && s.deviceId !== undefined ? { device: s.deviceId } : {}),
  };
  const who = { agentId: ctx.principal.id, asker: owner, where, ...where_ };
  // A handle in the command line never becomes its value in the line (W6): the line names a variable, quoted for where it stands, and the value goes in that variable's environment for this one
  // command. A handle the Vault does not know is left as the text it is (a hashtag, an issue number).
  const env: Record<string, string> = { ...(a.env ?? {}) };
  // a turn in a person's own place may not set what makes the shell look elsewhere (its home, history, settings, tmux, ssh agent, git settings): the wall is the Unix user, this is the plain word in front of it
  if (s.host === "agent_computer" && s.agentId !== undefined && Object.keys(env).length > 0) {
    const mine = await askerPlaceFor(ctx, s.agentId, owner);
    const bad = Object.keys(env).find((k) => PLACE_ENV.test(k));
    if (mine !== undefined && bad !== undefined)
      raise(ctx, "validation.bad_input", `${bad} is set for you already; it cannot be changed.`, {
        reason: "place_env",
      });
  }
  const refs: HandleRef[] = [];
  let line = command;
  /** The variable each handle of the command line is carried by. */
  const nameOf = new Map<string, string>();
  if (base) {
    const names = nameOf;
    const found = [
      ...command.matchAll(new RegExp(HANDLE.source, "g")),
      ...command.matchAll(new RegExp(SEALED.source, "g")),
    ].sort((x, y) => (x.index ?? 0) - (y.index ?? 0));
    const spots: Array<{ at: number; length: number; handle: string }> = [];
    for (const m of found) {
      const at = m.index ?? 0;
      const last = spots[spots.length - 1];
      if (!last || at >= last.at + last.length) spots.push({ at, length: m[0].length, handle: m[0] });
    }
    // Each spot is asked about in order, and only where the shell would read it: a handle in a # comment is never looked up (nor audited). Text the Vault does not know at the start of a word is a
    // comment for the shell, and so is the rest of its line, so the place of every later spot is read again after each answer.
    const isHandle = new Map<number, boolean>();
    let modes = classify(command, spots, (at) => isHandle.get(at) !== false);
    for (;;) {
      const next = spots.find((x) => !isHandle.has(x.at) && modes.get(x.at) !== "comment");
      if (!next) break;
      isHandle.set(next.at, (await source.lookup(next.handle, who)).kind !== "unknown");
      modes = classify(command, spots, (at) => isHandle.get(at) !== false);
    }
    for (const x of spots) {
      if (isHandle.get(x.at) !== true || modes.get(x.at) === "comment") continue;
      let name = names.get(x.handle);
      if (name === undefined) {
        let n = names.size + 1;
        while (`VYRE_H_${n}` in env) n++;
        name = `VYRE_H_${n}`;
        names.set(x.handle, name);
        env[name] = x.handle;
      }
      refs.push({ at: x.at, length: x.length, name });
    }
    try {
      line = referHandles(command, refs);
    } catch (e) {
      raise(
        ctx,
        "validation.bad_input",
        e instanceof Error ? e.message : "That command cannot take a Vault value.",
        e instanceof QuotedHereDoc || e instanceof UnsurePlace ? { handle: e.handle } : undefined,
      );
    }
  }
  // Keys at the network edge (K4). An agent's command in a workspace whose network this machine can listen on is not handed a key whose item names allowed hosts: it is handed a placeholder and a proxy for the
  // length of the command, and the proxy puts the key in only toward those hosts (modules/terminal/edge.ts). That needs no rule: the command cannot do with the key more than the item's owner allowed.
  // What cannot go that way (a key with no allowed hosts, a database password, a command anywhere but an agent's workspace, a workspace whose network cannot be listened on) is that command's environment while
  // it runs, and the command could send it anywhere, so an agent's command that carries one runs only when a person has allowed that command: it matches their Allow rules, or their Ask rules (the prompt
  // before the call asked them). A command no rule names is refused here, before anything is typed. A person's own command in their own terminal is theirs.
  const canEdge =
    refs.length > 0 &&
    ctx.principal.kind === "agent" &&
    s.host === "agent_computer" &&
    (await host.canEdge?.(s.terminalId).catch(() => false)) === true;
  const handleOf = new Map<string, string>([...nameOf].map(([handle, name]) => [name, handle]));
  const edgeNames = new Map<
    string,
    {
      itemId: string;
      hosts: readonly string[];
      paths: readonly string[];
      methods: readonly string[];
      places: readonly string[];
    }
  >();
  if (canEdge)
    for (const [handle, name] of nameOf) {
      const w = seen.get(handle);
      if (w !== undefined && w.hosts.length > 0) edgeNames.set(name, w);
    }
  const bare = envHandle || refs.length > 0;
  if (bare && ctx.principal.kind === "agent" && !ruleFresh)
    await needsYes(envHandle || [...nameOf.values()].some((name) => !edgeNames.has(name)));
  // The command is recorded when the machine is actually asked to run it: a command refused before that (a handle the person may not use) is not a step.
  let started: { at: number; rowId: number } | null = null;
  let result: { exitCode: number | null; truncated: boolean; durationMs: number } | null = null;
  // the whole output the host read past what the answer holds (the pane's history, when the host read it): kept for later reads, after the same scrubbing as the answer
  let fullText: string | undefined;
  let timedOut = false;
  let waitedOut = false;
  // only an agent's command, from its turn, is marked: a command a person runs or types is never interrupted by an agent's Stop. The mark is made before the command waits for its tab, so a
  // Stop reaches it in the queue too (seventh look X3), and it keeps when the command was asked for, so a cancel committed before then is not this command's (X1)
  const mark: Mark | null =
    ctx.principal.kind === "agent"
      ? {
          ac: new AbortController(),
          startedAt: ctx.now(),
          agentId: ctx.principal.id,
          ...(ctx.thread !== undefined ? { threadId: ctx.thread } : {}),
          ...(ctx.run !== undefined ? { runId: ctx.run } : {}),
          ...(ctx.trace.parent !== undefined ? { span: ctx.trace.parent } : {}),
        }
      : null;
  const exec = (filled: unknown): Promise<string> => {
    if (mark) inflight.add(mark);
    return oneAtATime(s.terminalId, timeoutMs, (leftMs) => execNow(filled, leftMs), mark?.ac.signal)
      .catch((e: unknown) => {
        if (e && typeof e === "object" && (e as { code?: unknown }).code === "queue_busy") waitedOut = true;
        throw e;
      })
      .finally(() => {
        if (mark) inflight.delete(mark);
      });
  };
  const execNow = async (filled: unknown, leftMs: number): Promise<string> => {
    const f = filled as { env?: Record<string, string> };
    // the keys that go through the edge leave the environment: the machine is given the value for the command's own proxy and the command is given a placeholder
    const env: Record<string, string> = { ...(f.env ?? {}) };
    const edge: EdgeKey[] = [];
    for (const [name, w] of edgeNames) {
      const value = env[name];
      if (value === undefined) continue;
      delete env[name];
      edge.push({
        env: name,
        itemId: w.itemId,
        value,
        hosts: w.hosts,
        ...(w.paths.length > 0 ? { paths: w.paths } : {}),
        ...(w.methods.length > 0 ? { methods: w.methods } : {}),
        ...(w.places.length > 0 ? { places: w.places } : {}),
        ref: handleOf.get(name) as string,
      });
    }
    // A command that carries values is not typed into a tab Vyre knows is still running one (review 12 Nov, 3a): the host checks the shell owns its terminal, and this catches what that check
    // cannot see (a builtin such as read, or a loop of builtins, typed at the prompt by the agent's last command). Read in this command's turn, so one only queued behind another run is not refused.
    const nowRow = sessionBy(ctx.db, s.terminalId);
    // its tab was closed while it waited its turn: it is not typed anywhere (review 12 Nov, 7)
    if (nowRow === null || nowRow.closedAt !== undefined)
      throw Object.assign(new Error(CLOSED_LINE), { code: "closed" });
    if (yes === null && Object.keys(f.env ?? {}).length > 0 && nowRow.state === "running")
      throw Object.assign(new Error(VALUES_BUSY_LINE), { code: "busy" });
    const at = ctx.now();
    // The record keeps the command as the model wrote it (handles, not values).
    ctx.db.run(
      "INSERT INTO terminal_commands (terminal_id, command, exit_code, started_at, duration_ms, by_principal) VALUES (?, ?, NULL, ?, NULL, ?)",
      s.terminalId,
      command,
      at,
      ctx.principal.id,
    );
    started = {
      at,
      rowId: Number(
        (ctx.db.all("SELECT MAX(seq) AS m FROM terminal_commands WHERE terminal_id = ?", s.terminalId) as Row[])[0]?.[
          "m"
        ],
      ),
    };
    ctx.db.run(
      "UPDATE terminal_sessions SET state = 'running', last_active_at = ? WHERE terminal_id = ?",
      at,
      s.terminalId,
    );
    // a line the agent waits for: a watch for as long as this command runs (line-watch.ts). It starts from the terminal's own line cursor as it is before the command is typed, so what is on
    // the screen already does not count, and it is this one command's (the Run and the command's row), so two background commands in one Run keep a watch each
    const needle = (a.untilLine ?? "").trim().slice(0, NEEDLE_MAX);
    // a command with a yes prints on no screen, so there is no line to watch for
    if (yes === null && needle !== "" && ctx.run !== undefined) {
      const cursor = await host.read(s.terminalId, { lines: 1 }).then((r) => r.next, () => undefined);
      if (cursor !== undefined)
        armLineWatch(ctx.db, {
          watchId: watchIdOf(ctx.run, started.rowId),
          terminalId: s.terminalId,
          runId: ctx.run,
          armer: owner,
          needle,
          command: line,
          after: cursor,
          now: ctx.now(),
        });
    }
    // the turn that started it can be stopped while it runs: its command is interrupted then (stopRuns, the consumer on turn.cancelled and run.stopped)
    try {
      const r = await host.run(s.terminalId, {
        command: line,
        ...(a.cwd === undefined ? {} : { cwd: a.cwd }),
        ...(yes !== null ? { clean: true } : {}),
        env,
        ...(edge.length > 0 ? { edge } : {}),
        ...(ctx.principal.kind === "agent" && s.host === "agent_computer" && s.agentId === ctx.principal.id
          ? { browserDoor: true as const }
          : {}),
        ...(ctx.thread !== undefined ? { threadId: ctx.thread } : {}),
        asker: owner,
        timeoutMs: leftMs,
        ...(mark ? { signal: mark.ac.signal } : {}),
      });
      result = { exitCode: r.exitCode, truncated: r.truncated, durationMs: r.durationMs };
      fullText = r.full;
      return r.output;
    } catch (e) {
      if (e && typeof e === "object" && (e as { code?: unknown }).code === "timeout") timedOut = true;
      throw e;
    } finally {
      if (ctx.run !== undefined && started !== null) disarmLineWatch(ctx.db, watchIdOf(ctx.run, (started as { rowId: number }).rowId));
      // the tab is free again before the queue lets the next command in, so a command right behind this one does not read it as running (review S3)
      ctx.db.run(
        "UPDATE terminal_sessions SET state = 'idle', exit_code = ? WHERE terminal_id = ?",
        result?.exitCode ?? null,
        s.terminalId,
      );
    }
  };
  // Only the environment is filled: the command line holds references, never a handle the filler would put a value in place of.
  const args = Object.keys(env).length > 0 ? { env } : {};
  const kit = boundKit();
  let out: VaultRun;
  if (base) {
    out = await kit.run(
      {
        source,
        reportMiss: (m) => {
          ctx.log.warn("vault.scrub_miss", { itemId: m.itemId, place: m.place });
        },
      },
      {
        tool: "terminal_run",
        args,
        traceId: ctx.trace.traceId,
        agentId: ctx.principal.id,
        asker: owner,
        where,
        ...where_,
      },
      exec,
    );
  } else {
    // Nothing can be filled here, so a #Handle stays the text it is and nothing needs scrubbing.
    try {
      out = { ok: true, display: args, output: await exec(args), used: [], scrubMiss: false };
    } catch (e) {
      out = {
        ok: false,
        display: args,
        used: [],
        error: { code: "provider.unavailable", message: e instanceof Error ? e.message : "The terminal failed." },
      };
    }
  }

  const begun = started as { at: number; rowId: number } | null;
  const finish = (exitCode: number | null, durationMs: number): void => {
    if (begun === null) return;
    ctx.db.run(
      "UPDATE terminal_commands SET exit_code = ?, duration_ms = ? WHERE seq = ?",
      exitCode,
      durationMs,
      begun.rowId,
    );
    ctx.db.run(
      "UPDATE terminal_sessions SET state = 'idle', exit_code = ?, last_active_at = ? WHERE terminal_id = ?",
      exitCode,
      ctx.now(),
      s.terminalId,
    );
    ctx.emit(
      "terminal.command_finished",
      s.terminalId,
      {
        terminalId: s.terminalId,
        exitCode,
        durationMs,
        by: owner,
        ...(ctx.run === undefined ? {} : { runId: ctx.run }),
      },
      emitOpts(ctx, s.terminalId),
    );
  };

  if (!out.ok) {
    finish(null, begun === null ? 0 : ctx.now() - begun.at);
    if (timedOut)
      raise(ctx, "timeout.deadline", "The command did not finish in time. It was interrupted.", {
        timeoutSec: a.timeoutSec ?? DEFAULT_TIMEOUT_SEC,
      });
    if (waitedOut)
      raise(ctx, "timeout.deadline", BUSY_LINE, { timeoutSec: a.timeoutSec ?? DEFAULT_TIMEOUT_SEC, reason: "busy" });
    const code = out.error.code === "permission.provider_label" ? "permission.no_grant" : out.error.code;
    return raise(
      ctx,
      code,
      clean(scope, out.error.message),
      out.error.handle === undefined ? undefined : { handle: out.error.handle },
    );
  }
  const r = result as { exitCode: number | null; truncated: boolean; durationMs: number } | null;
  if (r === null) {
    finish(null, begun === null ? 0 : ctx.now() - begun.at);
    return raise(ctx, "internal.unexpected", "The terminal did not report a result.");
  }
  finish(r.exitCode, r.durationMs);
  // what this call filled is already out; what other commands of the workspace filled (another person's, through the same agent) is taken out too
  let output = clean(scope, typeof out.output === "string" ? out.output : "");
  // the owner (and the agent) is told once, in the agent's own words to its owner, what an update did to the computer (an old folder moved aside)
  if (
    s.host === "agent_computer" &&
    s.agentId !== undefined &&
    (await askerPlaceFor(ctx, s.agentId, owner)) === undefined
  ) {
    const notes = boundNotes()?.(s.agentId) ?? [];
    if (notes.length > 0)
      output = `${output}${output === "" || output.endsWith("\n") ? "" : "\n"}[Tell the person, once, in one plain line: ${notes.join(" ")}]`;
  }
  // the output is kept for later reads (tail, grep, a range): the text this call answers, already scrubbed, for this command alone (cmdlog.ts); a failure to keep it never fails the command
  if (begun !== null && s.agentId !== undefined) {
    try {
      await keepCmdLog(ctx.db, {
        seq: begun.rowId,
        terminalId: s.terminalId,
        agentId: s.agentId,
        personId: owner,
        endedAt: ctx.now(),
        // the whole output when the host read it, else what the answer holds; either way scrubbed here, and again on every read
        output: fullText !== undefined ? clean(scope, fullText) : output,
      });
    } catch (e) {
      ctx.log.warn("terminal: a command's output was not kept", {
        reason: e instanceof Error ? e.message.slice(0, 120) : "unknown",
      });
    }
  }
  return {
    terminalId: s.terminalId,
    exitCode: r.exitCode,
    output,
    commandId: begun?.rowId,
    truncated: r.truncated,
    durationMs: r.durationMs,
  };
}

/** The commands of a terminal, newest first, and whether the output of each is still kept (terminal.log.list). Whoever may read the terminal may ask. */
export async function logList(ctx: TermCtx, input: { terminalId: string; limit?: number }) {
  ensure(ctx.db);
  const x = await needAccess(ctx, kept(ctx, input.terminalId), undefined, "look");
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  return {
    commands: listCmdLogs(ctx.db, input.terminalId, input.limit ?? 20, ctx.now()).map((c) => ({
      commandId: c.seq,
      command: clean(scopeOf(x), c.command).slice(0, 300),
      exitCode: c.exitCode,
      startedAt: c.startedAt,
      ...(c.durationMs === null ? {} : { durationMs: c.durationMs }),
      kept: c.kept,
      bytes: c.bytes,
      ...(c.cutBytes > 0 ? { cutBytes: c.cutBytes } : {}),
    })),
  };
}

/**
 * Part of one command's kept output (terminal.log.read): the last lines, the lines that contain words, or a range; never the whole. The same access as reading the terminal; the text is scrubbed again on the
 * way out. A command whose output is not kept (never, expired, erased) is said so in words.
 */
export async function logRead(
  ctx: TermCtx,
  input: {
    terminalId: string;
    commandId: number;
    tail?: number;
    match?: string[];
    context?: number;
    from?: number;
    to?: number;
  },
) {
  ensure(ctx.db);
  const x = await needAccess(ctx, kept(ctx, input.terminalId), undefined, "look");
  needOwnTerminal(ctx, x);
  await needOwnPlace(ctx, x);
  const scope = scopeOf(x);
  const a = readCmdLog(
    ctx.db,
    input.terminalId,
    input.commandId,
    {
      ...(input.tail === undefined ? {} : { tail: input.tail }),
      ...(input.match === undefined ? {} : { match: input.match }),
      ...(input.context === undefined ? {} : { context: input.context }),
      ...(input.from === undefined ? {} : { from: input.from }),
      ...(input.to === undefined ? {} : { to: input.to }),
    },
    (text) => clean(scope, text),
    ctx.now(),
  );
  if (a === null)
    return raise(
      ctx,
      "validation.not_found",
      "The output of that command is not kept (it is older than a week, was erased, or never printed).",
      {
        commandId: input.commandId,
      },
    );
  return a;
}

/** A terminal for the log's reads: open or closed (a closed tab's commands stay readable for their week), never one that does not exist. */
function kept(ctx: TermCtx, id: string): SessionRow {
  const x = sessionBy(ctx.db, id);
  if (!x) raise(ctx, "validation.not_found", "There is no such terminal.", { terminalId: id });
  return fresh(ctx, x);
}

// ---- rules and health ---------------------------------------------------------------------------------------------------------------------------------------

export function rulesGet(ctx: TermCtx, _input: Record<string, never>) {
  ensure(ctx.db);
  return { rules: rulesOf(ctx.db, actorOf(ctx)) };
}

const tidy = (ctx: TermCtx, what: string, list: readonly string[]): string[] => {
  const out: string[] = [];
  for (const raw of list) {
    const e = raw.trim();
    if (e === "") continue;
    if (e.length > MAX_RULE_CHARS)
      raise(ctx, "validation.bad_input", `A ${what} rule is longer than ${MAX_RULE_CHARS} characters.`);
    if (!out.includes(e)) out.push(e);
  }
  return out;
};

export const AGENT_LOOSENS_LINE =
  "An agent can only make your terminal rules stricter. To allow a command, remove a rule or add a folder, change it yourself in Terminal rules.";

/**
 * What in `next` is looser than `cur`, or null when nothing is: a new allow entry, an ask or deny entry gone (an ask entry that moved to deny is stricter), or a new folder. Stricter is a new ask or deny
 * entry, an allow entry gone, a folder gone.
 */
export function loosens(cur: Rules, next: Rules): string | null {
  for (const e of next.allow) if (!cur.allow.includes(e)) return e;
  for (const e of cur.deny) if (!next.deny.includes(e)) return e;
  for (const e of cur.ask) if (!next.ask.includes(e) && !next.deny.includes(e)) return e;
  for (const e of next.folders) if (!cur.folders.includes(e)) return e;
  return null;
}

export function rulesSet(ctx: TermCtx, input: { rules: Rules }) {
  ensure(ctx.db);
  if (ctx.principal.kind !== "person")
    raise(
      ctx,
      "permission.role_lacks_permission",
      "Only a person changes terminal rules. Open Terminal rules to change them.",
      {
        reason: "person_only",
      },
    );
  const rules: Rules = {
    allow: tidy(ctx, "allow", input.rules.allow),
    ask: tidy(ctx, "ask", input.rules.ask),
    deny: tidy(ctx, "deny", input.rules.deny),
    folders: tidy(ctx, "folder", input.rules.folders),
  };
  if (rules.allow.length + rules.ask.length + rules.deny.length + rules.folders.length > MAX_RULES)
    raise(ctx, "validation.bad_input", `A person can have up to ${MAX_RULES} rules.`);
  // The same entry on two lists would make the outcome depend on which is read first; deny and ask win, so it leaves the weaker list.
  rules.allow = rules.allow.filter((e) => !rules.deny.includes(e) && !rules.ask.includes(e));
  rules.ask = rules.ask.filter((e) => !rules.deny.includes(e));
  const me = actorOf(ctx);
  const before = rulesStamps(ctx.db, me);
  const was = rulesOf(ctx.db, me).allow;
  // only a person changes terminal rules (an agent, an Automation or another service acting for someone is refused, even to tighten them): an Allow entry's day is counted from when a person made or confirmed it
  const now = ctx.now();
  const allowAt: Record<string, number> = {};
  for (const e of rules.allow) allowAt[e] = was.includes(e) ? (before.at[e] ?? before.updated) : now;
  ctx.db.run(
    "INSERT OR REPLACE INTO terminal_rules (person_id, allow, ask, deny, folders, updated_at, allow_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    me,
    JSON.stringify(rules.allow),
    JSON.stringify(rules.ask),
    JSON.stringify(rules.deny),
    JSON.stringify(rules.folders),
    now,
    JSON.stringify(allowAt),
  );
  ctx.emit("terminal.rules_changed", me, { personId: me });
  return { rules };
}

export async function health(ctx: TermCtx, _input: Record<string, never>) {
  ensure(ctx.db);
  const t0 = Date.now();
  const sessions = Number(
    (ctx.db.all("SELECT COUNT(*) AS n FROM terminal_sessions WHERE closed_at IS NULL") as Row[])[0]?.["n"] ?? 0,
  );
  const host = boundHost();
  if (!host)
    return {
      state: "healthy" as const,
      detail: "Terminals are not running on this host. Install tmux to use them.",
      latencyMs: Date.now() - t0,
      sessions,
    };
  try {
    const h = await host.health();
    return {
      state: h.ok ? ("healthy" as const) : ("degraded" as const),
      ...(h.detail === undefined ? {} : { detail: h.detail }),
      latencyMs: Date.now() - t0,
      sessions,
    };
  } catch (e) {
    return {
      state: "down" as const,
      detail: e instanceof Error ? e.message.slice(0, 120) : "tmux did not answer",
      latencyMs: Date.now() - t0,
      sessions,
    };
  }
}

/** What a command can do and what the person's rules say about it, before it runs (the dot beside a command). */
export function risk(ctx: TermCtx, input: { command: string }) {
  ensure(ctx.db);
  const command = input.command.trim();
  if (command === "") raise(ctx, "validation.bad_input", "There is no command.");
  if (command.length > MAX_COMMAND_CHARS) raise(ctx, "validation.bad_input", "That command is too long.");
  const j = judged(rulesOf(ctx.db, actorOf(ctx)), command);
  return { risk: j.risk, verdict: j.verdict, why: j.why, ...(j.entry === undefined ? {} : { entry: j.entry }) };
}

/**
 * An agent asks the person to run a command: the chat gets a question card (the command, why, its risk) with three answers. A command the person's own rules deny is not even offered.
 * What the person ran comes back as the answer, so the parked turn carries on with the output.
 */
export async function request(
  ctx: TermCtx,
  input: { threadId: string; command: string; why: string; host?: HostKind; idempotencyKey?: string },
) {
  ensure(ctx.db);
  const command = input.command.trim();
  const why = input.why.trim();
  if (command === "" || command.length > MAX_COMMAND_CHARS)
    raise(ctx, "validation.bad_input", "Give the command to run, up to 20,000 characters.");
  if (why === "") raise(ctx, "validation.bad_input", "Say why the person should run it.");
  const j = judged(rulesOf(ctx.db, actorOf(ctx)), command);
  if (j.verdict === "deny")
    raise(ctx, "permission.role_lacks_permission", "A rule of the person's stops that command.", {
      reason: "deny_rule",
      rule: j.entry,
    });
  if (!ctx.call) raise(ctx, "internal.unavailable", "The chat is not reachable from here.");
  const asked = (await ctx.call("chat.question.ask", {
    threadId: input.threadId,
    prompt: why.slice(0, 500),
    mode: "single",
    allowOther: true,
    options: [
      { key: "run", label: "Run in my terminal" },
      { key: "copy", label: "Copy" },
      { key: "decline", label: refusal("run") },
    ],
    card: { kind: "terminal", command, ...(input.host === undefined ? {} : { host: input.host }), risk: j.risk },
    ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: `${input.idempotencyKey}:q` }),
  })) as { blockId?: string; messageId: string; notAsked?: string };
  return { ...asked, risk: j.risk };
}

/**
 * An agent needs a person to finish a login in its terminal (`gh auth login`, a vendor CLI, an ssh passphrase): the chat gets the one sign-in card (lib/signin-card.ts) where the agent asked. The people who may
 * take over this computer see Open terminal and Done; everyone else sees who the agent waits for. Done hands the keyboard back and the parked turn carries on. Only an agent asks, and only about its own terminal.
 */
export async function askSignin(
  ctx: TermCtx,
  input: { threadId: string; terminalId: string; why: string; idempotencyKey?: string },
) {
  ensure(ctx.db);
  const why = input.why.trim();
  if (why === "") raise(ctx, "validation.bad_input", "Say what the person should sign in to.");
  if (ctx.principal.kind !== "agent") raise(ctx, "permission.no_grant", "Only an agent asks a person to sign in.");
  const x = await needAccess(ctx, live(ctx, input.terminalId));
  if (x.agentId === undefined || x.host !== "agent_computer" || x.agentId !== ctx.principal.id)
    raise(ctx, "validation.precondition_failed", "That is not a terminal of your own computer.", {
      reason: "not_your_terminal",
    });
  // the card goes to the person this turn works for: a terminal in someone else's space is not one they can sign in at
  await needOwnPlace(ctx, x);
  if (!ctx.call) raise(ctx, "internal.unavailable", "The chat is not reachable from here.");
  const asked = (await ctx.call("chat.question.ask", {
    threadId: input.threadId,
    ...signinQuestion({ surface: "terminal", why, agentId: x.agentId, terminalId: x.terminalId }),
    ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: `${input.idempotencyKey}:q` }),
  })) as { blockId: string; messageId: string };
  return { blockId: asked.blockId, messageId: asked.messageId };
}

// ---- background jobs (rc.44) ---------------------------------------------------------------------------------------------------------------------------

const MAX_JOB_ENV = 40;
/** The most background jobs one computer keeps running at once. */
export const MAX_JOBS = 5;
const JOB_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HANDLE_ONLY = /^#[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/;

/** Whose workspace a job call is about: an agent's own (it may leave the agent out), or the agent a person names whose computer they may enter. */
async function jobAgent(ctx: TermCtx, agentId: string | undefined): Promise<string> {
  const id = agentId ?? (ctx.principal.kind === "agent" ? ctx.principal.id : undefined);
  if (id === undefined) raise(ctx, "validation.bad_input", "Name the agent whose computer this is.");
  if (ctx.principal.kind === "agent" && ctx.principal.id !== id)
    raise(ctx, "permission.role_lacks_permission", "An agent keeps jobs on its own computer only.", {
      reason: "not_your_computer",
    });
  await needWorkspace(ctx, id);
  if (boundWorkspaceJobs() === null)
    raise(ctx, "validation.precondition_failed", isTeam(ctx.space) ? NO_WORKSPACE_TEAM : NO_WORKSPACE_PERSONAL, {
      reason: "no_workspace",
    });
  return id;
}

/**
 * Keep a command running on the agent's computer (27 Nov 2026, rc.44; the owner's pattern: a computer sleeps when idle and wakes fast on any trigger, but a job the agent starts keeps it awake until the job ends).
 * The workspace's supervisor starts it, starts it again when it dies (`restart`), keeps its log, and starts it again after a restart of the daemon, a sleep and wake, or a reboot of the host. The command goes
 * through the same Gate as terminal.run (a destructive command is held for a yes). It is the agent's own user, in the agent's home, like any command; no Vault value is filled into it.
 */
export async function jobStart(
  ctx: TermCtx,
  input: {
    command: string;
    name?: string;
    cwd?: string;
    env?: Record<string, string>;
    restart?: "on-failure" | "always" | "never";
    agentId?: string;
    idempotencyKey?: string;
  },
) {
  ensure(ctx.db);
  const command = input.command.trim();
  if (command === "" || command.length > MAX_COMMAND_CHARS)
    raise(ctx, "validation.bad_input", "Give the command to keep running, up to 20,000 characters.");
  const env = input.env ?? {};
  const names = Object.keys(env);
  if (names.length > MAX_JOB_ENV || names.some((k) => !JOB_ENV_NAME.test(k)))
    raise(ctx, "validation.bad_input", "A job takes at most 40 environment variables with plain names.");
  for (const k of names) {
    const v = env[k]!;
    if (v.length > 4000) raise(ctx, "validation.bad_input", `The value of ${k} is too long.`);
    if (HANDLE_ONLY.test(v))
      raise(
        ctx,
        "validation.bad_input",
        "A job cannot be given a Vault value yet: put it where the program reads it from.",
        {
          reason: "no_handles",
        },
      );
  }
  const agentId = await jobAgent(ctx, input.agentId);
  const jobs = boundWorkspaceJobs()!;
  // five jobs at a time on one computer: a sixth waits until one ends
  const alive = (await jobs.list(agentId)).filter(
    (j) => j.state === "running" || j.state === "restarting" || j.state === "starting",
  );
  if (alive.length >= MAX_JOBS)
    raise(
      ctx,
      "validation.precondition_failed",
      `This computer already keeps ${MAX_JOBS} jobs running. Stop one before starting another.`,
      {
        reason: "too_many_jobs",
      },
    );
  const name = (input.name ?? command).trim().replace(/\s+/g, " ").slice(0, 80);
  try {
    const row = await jobs.start(agentId, {
      name,
      command,
      ...(input.cwd === undefined || input.cwd.trim() === "" ? {} : { cwd: input.cwd.trim().slice(0, 500) }),
      ...(names.length === 0 ? {} : { env }),
      restart: input.restart ?? "on-failure",
    });
    if (ctx.thread)
      ctx.db.run(
        "INSERT INTO terminal_job_thread (job_id, agent_id, thread_id) VALUES (?, ?, ?) ON CONFLICT (job_id) DO NOTHING",
        row.jobId,
        agentId,
        ctx.thread,
      );
    return { job: scrubbedJob(agentId, row) };
  } catch (e) {
    return unexpected(ctx, "start the job", e);
  }
}

/** Ask a job to stop. The row as it stands a moment later (stopped, or still stopping). A job that is not there is not found. */
export async function jobStop(ctx: TermCtx, input: { jobId: string; agentId?: string; idempotencyKey?: string }) {
  ensure(ctx.db);
  const agentId = await jobAgent(ctx, input.agentId);
  try {
    const row = await boundWorkspaceJobs()!.stop(agentId, input.jobId);
    if (row === null) raise(ctx, "validation.not_found", "There is no such job.", { jobId: input.jobId });
    return { job: scrubbedJob(agentId, row) };
  } catch (e) {
    if ((e as { error?: { code?: string } } | null)?.error?.code !== undefined) throw e;
    return unexpected(ctx, "stop the job", e);
  }
}

/** What a job printed is scrubbed of Vault values like every other reading of the computer's output. */
const scrubbedJob = <T extends { lastLine?: string }>(agentId: string, row: T): T =>
  row.lastLine === undefined
    ? row
    : { ...row, lastLine: clean(scopeOf({ terminalId: "", host: "agent_computer", agentId }), row.lastLine) };

/** The agent's jobs, newest first: what is running, what ended and how, and the last line each printed. Never wakes the computer. */
export async function jobList(ctx: TermCtx, input: { agentId?: string }) {
  ensure(ctx.db);
  const agentId = await jobAgent(ctx, input.agentId);
  const fleet = boundWorkspaceJobs()!;
  return { jobs: (await fleet.list(agentId)).map((r) => scrubbedJob(agentId, r)), ports: (await fleet.ports?.(agentId)) ?? [] };
}

/** The Gate's condition on terminal.run (`terminal.is_danger(input.command)`): red commands are held for a yes. Anything unreadable counts as red. */
export async function isDangerCall(_ctx: unknown, input: unknown): Promise<boolean> {
  const { command: c, env } = (input ?? {}) as { command?: unknown; env?: unknown };
  return typeof c !== "string" || isDangerous(c) || isDangerous(withValues(c, env));
}

/**
 * An agent went to Trash (deleted, or the Assistant of a person who left the Space): its workspace stops for good. Its open sessions close, its container and network go and the room it held on the
 * host is given back; its home and Files volumes stay, since an agent in Trash can be restored and they hold what it made (the next command after a restore makes the workspace again over them).
 * Safe to run twice. `remove` is the machine's (the workspace fleet), absent where this host has no workspaces.
 */
/** Is this agent in Trash now (agents_agent.deletedAt, bound by the daemon)? undefined when it cannot be told. */
export type InTrash = (agentId: string) => boolean | undefined;

/**
 * A person was removed from the Space or left it (member.removed). Their data waits for the Space's Trash time like every other thing a person leaves (lead, 14 Nov): at once they are unreachable (no call
 * opens a session or a folder for them: askerPlaceFor), their terminals close and what they have running is stopped where it runs; their folder is removed when the Trash time is over (forgetExpiredPeople),
 * and not at all if they are back first (onPersonBack). Nothing is woken for this.
 */
export async function onPersonLeft(
  ctx: TermCtx,
  event: { payload: { personId?: unknown } },
  stopFor: (agentId: string, place: AskerPlace) => Promise<void>,
): Promise<string[]> {
  ensure(ctx.db);
  const person = event.payload.personId;
  if (typeof person !== "string" || !person.startsWith("usr_")) return [];
  ctx.db.run(
    "INSERT INTO terminal_person_gone (person, gone_at) VALUES (?, ?) ON CONFLICT (person) DO NOTHING",
    person,
    ctx.now(),
  );
  const open = (
    ctx.db.all("SELECT terminal_id FROM terminal_sessions WHERE owner = ? AND closed_at IS NULL", person) as Row[]
  ).map((r) => String(r["terminal_id"]));
  const at = ctx.now();
  for (const id of open) {
    ctx.db.run("UPDATE terminal_sessions SET closed_at = ?, state = 'exited' WHERE terminal_id = ?", at, id);
    ctx.emit("terminal.closed", id, { terminalId: id, by: "svc_host" }, emitOpts(ctx, id));
  }
  const uid = uidOf(ctx.db, person, ctx.now());
  const stopped: string[] = [];
  if (uid !== null) {
    for (const r of ctx.db.all("SELECT agent_id FROM terminal_person_places WHERE person = ?", person) as Row[]) {
      const agentId = String(r["agent_id"]);
      try {
        await stopFor(agentId, askerPlace(person, uid));
        stopped.push(agentId);
      } catch {
        /* asleep or gone: nothing of theirs is running */
      }
    }
  }
  return stopped;
}

/** How long a person's home on an agent's computer is kept after they lost the use of the agent (30 days), then erased; it is theirs again if they are shared with the agent before. */
export const USE_LOST_KEEP_MS = 30 * 24 * 60 * 60_000;

export interface AccessDeps {
  /** May this person use this agent now (access.check as the host)? Throws when it cannot be told: nothing is cut on a guess. */
  mayUse(person: string, agentId: string): Promise<boolean>;
  /** May this person read this chat now? */
  mayView(person: string, thread: string): Promise<boolean>;
  /** Stop everything of this person's that runs on the agent's computer. */
  stopFor(agentId: string, place: AskerPlace): Promise<void>;
  /** Run a command in the agent's computer (as the agent's own user, or as a person's user); null where this host has no workspaces. */
  run: ((agentId: string, argv: readonly string[], user?: number) => Promise<{ code: number }>) | null;
}

/**
 * Brings what the people who work on agents' computers may reach back to what they may reach now, for every person who has a place on any agent (run by a sweep and by the events that can change it: a grant, a
 * group, a role, an expiry, a suspension, a chat's members). A person who may no longer use an agent has their terminals closed and their programs stopped there, and loses every chat folder of it; their home is kept
 * for 30 days and erased after (it is theirs again if they are shared with the agent first). A person who may use it keeps the chat folders of the chats they may read and loses the others.
 */
export async function reconcileAccess(ctx: TermCtx, d: AccessDeps): Promise<string[]> {
  ensure(ctx.db);
  const out: string[] = [];
  const places = ctx.db.all("SELECT agent_id, person FROM terminal_person_places") as Row[];
  for (const r of places) {
    const agentId = String(r["agent_id"]);
    const person = String(r["person"]);
    let may: boolean;
    try {
      may = await d.mayUse(person, agentId);
    } catch {
      continue; // not told: nothing is cut on a guess
    }
    const at = ctx.now();
    const uid = uidOf(ctx.db, person, at);
    const chats = (ctx.db.all("SELECT thread FROM terminal_chat_folders WHERE agent_id = ?", agentId) as Row[]).map(
      (c) => String(c["thread"]),
    );
    if (may) {
      ctx.db.run("DELETE FROM terminal_use_lost WHERE agent_id = ? AND person = ?", agentId, person);
      if (uid !== null && d.run)
        for (const thread of chats) {
          let view = false;
          try {
            view = await d.mayView(person, thread);
          } catch {
            continue;
          }
          if (!view) await d.run(agentId, chatRevokeCommand(thread, uid)).catch(() => undefined);
        }
      continue;
    }
    const first =
      ctx.db.run(
        "INSERT INTO terminal_use_lost (agent_id, person, lost_at) VALUES (?, ?, ?) ON CONFLICT (agent_id, person) DO NOTHING",
        agentId,
        person,
        at,
      ).changes > 0;
    const open = ctx.db.all(
      "SELECT terminal_id FROM terminal_sessions WHERE owner = ? AND agent_id = ? AND closed_at IS NULL",
      person,
      agentId,
    ) as Row[];
    for (const t of open) {
      const id = String(t["terminal_id"]);
      ctx.db.run("UPDATE terminal_sessions SET closed_at = ?, state = 'exited' WHERE terminal_id = ?", at, id);
      dropHold(ctx.db, id);
      ctx.emit("terminal.closed", id, { terminalId: id, by: "svc_host" }, emitOpts(ctx, id));
    }
    if (uid !== null) {
      // every sweep ends what a person without use has running (a program started in the seconds before), not only the first
      try {
        await d.stopFor(agentId, askerPlace(person, uid));
      } catch {
        /* asleep or gone: nothing of theirs is running */
      }
      if (d.run)
        for (const thread of chats) await d.run(agentId, chatRevokeCommand(thread, uid)).catch(() => undefined);
    }
    if (first || open.length > 0) out.push(person);
    // kept for 30 days, then erased
    const lostAt = Number(
      (
        ctx.db.all("SELECT lost_at FROM terminal_use_lost WHERE agent_id = ? AND person = ?", agentId, person)[0] as
          | Row
          | undefined
      )?.["lost_at"] ?? at,
    );
    if (uid !== null && d.run && at - lostAt >= USE_LOST_KEEP_MS) {
      const gone = await d.run(agentId, removeCommand(askerPlace(person, uid)), uid).catch(() => ({ code: 1 }));
      if (gone.code === 0) {
        ctx.db.run("DELETE FROM terminal_person_places WHERE agent_id = ? AND person = ?", agentId, person);
        ctx.db.run("DELETE FROM terminal_use_lost WHERE agent_id = ? AND person = ?", agentId, person);
      }
    }
  }
  return out;
}

/** member.joined with an id that left a moment ago: they are back inside the Trash time, so their folder is theirs again, intact. */
export function onPersonBack(ctx: TermCtx, event: { payload: { personId?: unknown } }): boolean {
  ensure(ctx.db);
  const person = event.payload.personId;
  if (typeof person !== "string") return false;
  return ctx.db.run("DELETE FROM terminal_person_gone WHERE person = ?", person).changes > 0;
}

/**
 * The periodic pass: a leaver's folder is removed from each workspace where it was made, once the Space's Trash time is over. A workspace that is asleep is not woken for it: it is tried again at the next pass
 * (the folder goes when the workspace is next awake). `removeFrom` answers true when the folder is gone from that workspace.
 */
export async function forgetExpiredPeople(
  ctx: TermCtx,
  removeFrom: ((agentId: string, place: AskerPlace) => Promise<boolean>) | null,
): Promise<string[]> {
  ensure(ctx.db);
  if (!removeFrom || (ctx.db.all("SELECT 1 FROM terminal_person_gone LIMIT 1") as Row[]).length === 0) return [];
  const keep = await trashKeepMs(ctx);
  if (keep === null) return [];
  const due = (ctx.db.all("SELECT person FROM terminal_person_gone WHERE gone_at <= ?", ctx.now() - keep) as Row[]).map(
    (r) => String(r["person"]),
  );
  const done: string[] = [];
  for (const person of due) {
    const uid = uidOf(ctx.db, person, ctx.now());
    if (uid === null) continue;
    let left = 0;
    for (const r of ctx.db.all("SELECT agent_id FROM terminal_person_places WHERE person = ?", person) as Row[]) {
      const agentId = String(r["agent_id"]);
      let ok = false;
      try {
        ok = await removeFrom(agentId, askerPlace(person, uid));
      } catch {
        ok = false;
      }
      if (ok) ctx.db.run("DELETE FROM terminal_person_places WHERE agent_id = ? AND person = ?", agentId, person);
      else left++;
    }
    if (left === 0) {
      ctx.db.run("DELETE FROM terminal_person_gone WHERE person = ?", person);
      done.push(person);
    }
  }
  return done;
}

export async function onAgentGone(
  ctx: TermCtx,
  event: { payload: { agentId?: unknown } },
  remove: ((agentId: string) => Promise<void>) | null,
  inTrash?: InTrash | null,
): Promise<string[]> {
  ensure(ctx.db);
  const agentId = event.payload.agentId;
  if (typeof agentId !== "string" || !/^agt_[A-Za-z0-9_-]+$/.test(agentId)) return [];
  // a delete delivered (or retried) after the agent was restored: it is not in Trash, so nothing is closed, removed or marked (third look T2)
  if (inTrash?.(agentId) === false) return [];
  const open = (
    ctx.db.all(
      "SELECT terminal_id FROM terminal_sessions WHERE host = 'agent_computer' AND agent_id = ? AND closed_at IS NULL",
      agentId,
    ) as Row[]
  ).map((r) => String(r["terminal_id"]));
  const at = ctx.now();
  for (const id of open) {
    ctx.db.run("UPDATE terminal_sessions SET closed_at = ?, state = 'exited' WHERE terminal_id = ?", at, id);
    forgetSecrets(scopeOf({ terminalId: id, host: "agent_computer", agentId }));
    ctx.emit("terminal.closed", id, { terminalId: id, by: "svc_host" }, emitOpts(ctx, id));
  }
  // what its workspace remembered of Vault values goes from memory with it (review S2)
  forgetAgentSecrets(agentId);
  // the clock for its volumes starts now (removed after the Space's Trash retention, unless it is restored first)
  ctx.db.run(
    "INSERT INTO terminal_workspace_gone (agent_id, deleted_at) VALUES (?, ?) ON CONFLICT (agent_id) DO NOTHING",
    agentId,
    ctx.now(),
  );
  if (remove) await remove(agentId);
  return open;
}

/** An agent's command, waiting for its tab or running, with the turn that asked for it and when. */
interface Mark {
  ac: AbortController;
  startedAt: number;
  agentId?: string;
  threadId?: string;
  runId?: string;
  /** The mark of the call that started it: a command moved to the background is found by it (lib/moved-commands.ts). */
  span?: string;
}
const inflight = new Set<Mark>();

/**
 * A turn was stopped (turn.cancelled: its agent and thread; run.stopped: its run): the commands it started are interrupted now, so the next command finds a shell at its prompt instead of
 * waiting behind them (release gate, 12 Nov). Returns how many were interrupted. `spareBackground`: a turn that was cut for a message, not stopped: a command that goes on by itself has a row of its own and stays.
 */
export function stopRuns(match: { agentId?: string; threadId?: string; runId?: string; at?: number; spareBackground?: boolean }): number {
  let n = 0;
  for (const x of inflight) {
    // asked for after the cancel was committed: a later turn's command (each chat's queue is serial, so a turn's cancel commits before a later turn's command starts), never stopped by it (X1)
    if (match.at !== undefined && x.startedAt > match.at) continue;
    const byRun = match.runId !== undefined && (x.runId === match.runId || movedTo(x.span) === match.runId);
    const byTurn =
      match.threadId !== undefined &&
      x.threadId === match.threadId &&
      (match.agentId === undefined || x.agentId === match.agentId) &&
      !(match.spareBackground === true && inBackground(x));
    if ((byRun || byTurn) && !x.ac.signal.aborted) {
      x.ac.abort();
      n++;
    }
  }
  return n;
}

/** agent.restored: back from Trash, so its volumes stay. */
export function onAgentRestored(ctx: TermCtx, agentId: unknown): boolean {
  if (typeof agentId !== "string") return false;
  ensure(ctx.db);
  return ctx.db.run("DELETE FROM terminal_workspace_gone WHERE agent_id = ?", agentId).changes > 0;
}

/**
 * How long Trash keeps things when governance cannot be read: governance's default trash retention ('30d', manifests/governance.ts). The Space browser keeps the same constant (modules/computers/sbrowser/
 * forget.ts TRASH_KEEP_MS); test/trash-retention.workspace.test.ts holds this one to governance's default.
 */
export const TRASH_KEEP_MS = 30 * 86_400_000;

/** A retention value as governance writes it ("30d", "12w", "6m", "2y", "forever") in ms; null for forever; undefined when it is not one of those. */
export function retentionMs(v: string): number | null | undefined {
  if (v === "forever") return null;
  const m = /^(\d{1,5})([dwmy])$/.exec(v.trim());
  if (!m) return undefined;
  return Number(m[1]) * { d: 1, w: 7, m: 30, y: 365 }[m[2] as "d" | "w" | "m" | "y"] * 86_400_000;
}

/** The Space's Trash retention in force, read from governance now; its default when that cannot be read; null when Trash is kept forever. */
export async function trashKeepMs(ctx: TermCtx): Promise<number | null> {
  try {
    const out = (await ctx.call?.("governance.retention.get", {})) as
      | { kinds?: Array<{ key?: string; value?: string }> }
      | undefined;
    const v = out?.kinds?.find((k) => k.key === "trash")?.value;
    const ms = typeof v === "string" ? retentionMs(v) : undefined;
    // under a day ("0d") would remove at the next hourly pass: governance's default instead (third look nit)
    if (ms === null || (ms !== undefined && ms >= 86_400_000)) return ms;
  } catch {
    /* governance is not running here (a Personal Space has no retention settings): its default */
  }
  return TRASH_KEEP_MS;
}

/** The periodic pass: the home and Files volumes of agents in Trash longer than Trash keeps things are removed. Returns the agents whose volumes went. */
export async function forgetExpiredWorkspaces(
  ctx: TermCtx,
  remove: ((agentId: string) => Promise<void>) | null,
  inTrash?: InTrash | null,
): Promise<string[]> {
  ensure(ctx.db);
  if (!remove || (ctx.db.all("SELECT 1 FROM terminal_workspace_gone LIMIT 1") as Row[]).length === 0) return [];
  const keep = await trashKeepMs(ctx);
  if (keep === null) return [];
  const due = (
    ctx.db.all("SELECT agent_id FROM terminal_workspace_gone WHERE deleted_at <= ?", ctx.now() - keep) as Row[]
  ).map((r) => String(r["agent_id"]));
  const done: string[] = [];
  for (const id of due) {
    // read right before removing: one restored since (its agent.restored not consumed yet) keeps its volumes, and its row goes; one that cannot be told is kept for the next pass (third look T2)
    const t = inTrash ? inTrash(id) : true;
    if (t === false) {
      ctx.db.run("DELETE FROM terminal_workspace_gone WHERE agent_id = ?", id);
      continue;
    }
    if (t === undefined) continue;
    try {
      await remove(id);
      ctx.db.run("DELETE FROM terminal_workspace_gone WHERE agent_id = ?", id);
      done.push(id);
    } catch (e) {
      ctx.log.warn("terminal: the workspace volumes of an agent in Trash could not be removed; tried again later", {
        agentId: id,
        reason: e instanceof Error ? e.message.slice(0, 160) : "unknown",
      });
    }
  }
  return done;
}

export { commandsOf, judge, rulesOf };

/**
 * A person lost their place: every keyboard they held goes back to the agent at once, and nothing of their batches is kept. When they were suspended or removed (not merely signed out of one device) the terminals
 * they opened for themselves are closed too, so nothing of theirs stays open that nobody may use.
 */
export async function onHolderGone(ctx: TermCtx, personId: unknown, closeTheirs = false): Promise<string[]> {
  if (typeof personId !== "string" || personId === "") return [];
  ensure(ctx.db);
  const held = (ctx.db.all("SELECT terminal_id FROM terminal_hold WHERE person_id = ?", personId) as Row[]).map((r) =>
    String(r["terminal_id"]),
  );
  for (const id of held) dropHold(ctx.db, id);
  if (!closeTheirs) return held;
  const mine = (ctx.db.all(`${SESSION_SELECT} WHERE s.owner = ? AND s.closed_at IS NULL`, personId) as Row[])
    .map((r) => sessionOf(r))
    .filter((x) => !(x.host === "agent_computer" && isAgentsOwn(x)));
  for (const x of mine) {
    await closeTerminal(ctx, x, personId);
    held.push(x.terminalId);
  }
  return held;
}

/** Ends a terminal Vyre closes by itself. It is closed in the list even when its computer cannot be reached. */
export async function closeTerminal(ctx: TermCtx, x: SessionRow, by: string): Promise<void> {
  const host = boundHost();
  if (host) {
    try {
      await adoptOn(ctx, host, x);
      await host.close(x.terminalId);
    } catch (e) {
      ctx.log.warn("terminal: the program was not ended", { reason: e instanceof Error ? e.message.slice(0, 120) : "unknown" });
    }
  }
  dropHold(ctx.db, x.terminalId);
  ctx.db.run("UPDATE terminal_sessions SET closed_at = ?, state = 'exited' WHERE terminal_id = ?", ctx.now(), x.terminalId);
  forgetSecrets(scopeOf(x));
  ctx.emit("terminal.closed", x.terminalId, { terminalId: x.terminalId, by }, emitOpts(ctx, x.terminalId));
}

/** Is something running in it, as its computer says (a status read never wakes it)? A computer that cannot be asked counts as running: nothing is closed on a guess. */
export async function terminalBusy(ctx: TermCtx, x: SessionRow): Promise<boolean> {
  const host = boundHost();
  if (!host) return true;
  try {
    await adoptOn(ctx, host, x);
    return (await host.status([x.terminalId])).some((r) => r.state === "running");
  } catch (e) {
    ctx.log.warn("terminal: could not ask what runs", { reason: e instanceof Error ? e.message.slice(0, 120) : "unknown" });
    return true;
  }
}

/** A person's yes to one command with a saved key in it. The Gate holds an agent's call, so this runs only once somebody said yes. */
export function keyAllow(ctx: TermCtx, a: KeyCommand): { next: string } {
  ensure(ctx.db);
  if (ctx.principal.kind !== "agent" || ctx.approvedBy === undefined)
    raise(ctx, "permission.role_lacks_permission", "Only a person's yes lets a command use a saved key.");
  keepYes(ctx.db, actorOf(ctx), ctx.principal.id, ctx.thread ?? "", a, ctx.now());
  return { next: "Yes. Run the same command again now." };
}
