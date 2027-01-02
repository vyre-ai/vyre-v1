// Module hooks at boot (rulings 31 and 32): the consumers and periodic jobs a live module exports, run by the host.
//   consumer  `export const consumers = { "<module>.<name>": { on: ["event.name", ...], run(ctx, event) } }`. The host runs it once per matching event, after the event is committed, at
//             least once: a cursor per consumer lives in modules.db (`host_hook_cursor`), and a restart picks up where it stopped. A consumer first seen starts at the end of the log
//             (history is not replayed into it). A consumer that throws is retried on the next pass; after MAX_TRIES it is skipped and logged so one bad event cannot hold the rest.
//             A consumer whose service is stopping throws the kept error (routes/errors.ts keptForRestart): that is not a try, the cursor stays on the event and the next start delivers it.
//   periodic  `export const periodic = { "<module>.<name>": { everyMs, run(ctx) } }`, run by the scheduler.
//   runs      the runs module exports `onRunFailed` and `sweepEscalations` by name (P-L6_11); the host maps them to the consumer `runs.alerts` and the periodic job `runs.escalations`.
// Both kinds get a full ctx: the host runs each through the invoke pipeline as a host-only capability (`host.hook.<name>`) that declares the events its module's capabilities emit, so
// ctx.emit, ctx.call, ctx.db (the module's own tables) and ctx.log behave as they do in a handler, and what is emitted commits with the same ids, clock and publish. The caller is the
// host service with `preAuth`: a hook acts as the system, not as a person.
// The async consumers a module also exports as projections (`mode: "async"`, kernel ProjectionHost) have another shape and are not touched here.
import { asPass } from "./pass-context.ts";
import { UNIT_MS, loopOverBudget, loopTurn } from "../../../lib/loop-budget.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import { isErased } from "../../../kernel/src/events/compact.ts";
import type { StoredEvent } from "../../../kernel/src/log/index.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { CtxSeed, Handler, Invoke } from "../invoke.ts";
import { fail, isKeptForRestart } from "../routes/errors.ts";
import type { RawDb } from "../ctx/db.ts";
import { NoHostCall } from "../../../lib/host-call.ts";
import { ERASE_CALL, ERASE_CALLERS } from "../../../lib/erase-agent.ts";

export const MAX_TRIES = 5;
const PAGE = 200;
/** How many of the newest events are remembered by number and name, so a consumer with nothing to do need not ask the log. */
const NEWEST = 2_000;
/** How long one consumer may go on before the ones before it may look for something new: a long pile (search after an import) must not keep the consumer that starts an agent waiting until it is read. */
const TURN_MS = 50;
/** A round starts over from the first one only when it has gone on this long. In a short round one slow job (an agent that is woken) would otherwise put off everybody after it, again and again: a card a person had answered stayed in Needs you. */
const START_OVER_MS = 200;
/** While a later one is still catching up, a consumer that stopped on an event is left alone this long: short rounds must not use up its tries in a second. Until then the ones after it are not asked for
 * anything new either: they would go ahead of it. A consumer that others name in `after` has this rest in every round: people who keep writing start round after round, and once its tries are gone the others
 * no longer wait for it. A little shorter than the scheduler's own pump (5 s), which tries it again. */
const RETRY_MS = 4_000;
/** Time that only goes forward, for how long something took. */
const realElapsed = (): number => realClock.monotonic?.() ?? realClock.now();
/** After this many ms of work the pass lets the event loop run (requests wait behind a long backlog otherwise). */
/** One time budget for the whole server (lib/loop-budget.ts): the hook pump, the projections pump and the sweeps count their work together. */
const overBudget = (): boolean => loopOverBudget(UNIT_MS);
const yieldTurn = loopTurn;
/** How often the runs module's escalation clock is swept. */
export const RUNS_ESCALATION_EVERY_MS = 60_000;
export const SYSTEM_PRINCIPAL = { kind: "service", id: "svc_host" } as const;

/**
 * The host calls that read or move what a person owns (the removal wizard: `<module>.owned_by`, `<module>.owned_held`, `files.owned_things`, `<module>.reassign_owned`). They are guarded twice (P-L7_21):
 *   by permission  the capability that carries them needs `members.remove`, the permission of members.remove itself, so only an admin who may remove people passes the pipeline;
 *   by path        the handler refuses unless the call is the host's own top-level hook call (origin "hook", depth 0): not a call from another module's ctx.call (depth 1 or more), not a gateway
 *                  or MCP call (origin user or mcp). The host reaches them only through people.ts, from members.remove and members.remove_preview, as the admin doing the removal,
 *                  and from spaces.leave, as the host, for the agents and automations of the signed-in person who leaves and nobody else's.
 * They are also not in the generated registry, so no route or MCP tool names them.
 */
export const GUARDED_CALL = /\.(owned_by|owned_held|owned_things|reassign_owned)$/;
export const GUARDED_CALL_PERMISSION = "members.remove";
/**
 * Host calls the host makes as itself and nobody else may: the save of a sign-in a CLI refreshed during a turn (`vault.signin_refreshed`, host/src/seams/signin-refresh.ts), or of one a crash left behind (`vault.signin_left`). The handler refuses unless the
 * call is the host's own top-level hook call as the host service: not a person's or an agent's call, not another module's ctx.call, not a gateway, session or MCP call.
 */
export const HOST_ONLY_CALL = /^(vault\.signin_(refreshed|left)|vault\.mine_(set|remove)|identity\.carry_(sign_in|use)|chat\.(next_in|shut_to|answer_home|answer_post)|gate\.recover|projects\.leaderless|chat\.cos_say|agents\.look_(due|claim|unclaim))$/;
/**
 * Host calls only one module's own path may make: the capability whose handler calls it (ctx.callerCap, set by the pipeline on every nested call) must be one of these. `terminal.workspace_revoke` cuts
 * an agent's workspace from a project at once, so only the projects module's removals may ask it (third look, 12 Nov): any other module's ctx.call could otherwise cut a member agent's workspace.
 */
export const MODULE_PATH_CALL: Readonly<Record<string, readonly string[]>> = {
  // what a fresh start would take and move, told only to the printout, which only the Space's owner may read
  "files.fresh_start": ["agents.fresh_start.preview"],
  "memory.fresh_start": ["agents.fresh_start.preview"],
  "chat.fresh_start": ["agents.fresh_start.preview"],
  "chat.fresh_start_left": ["agents.fresh_start.preview"],
  "terminal.fresh_start": ["agents.fresh_start.preview"],
  "backup.fresh_start_look": ["agents.fresh_start.preview"],
  "files.fresh_start_plan": ["agents.fresh_start.move_files", "agents.fresh_start.run"],
  "files.fresh_start_move": ["agents.fresh_start.move_files", "agents.fresh_start.run"],
  "files.fresh_start_close": ["agents.fresh_start.run"],
  "access.fresh_start_move": ["agents.fresh_start.move_files", "agents.fresh_start.run"],
  // the deleting itself: the owner's press may ask about holds and take the backup, and only the job may clear
  "backup.fresh_start": ["agents.fresh_start.run"],
  "chat.fresh_start_clear": ["agents.fresh_start.run", "host.hook.periodic.agents.erase_job"],
  "memory.fresh_start_clear": ["agents.fresh_start.run", "host.hook.periodic.agents.erase_job"],
  "search.fresh_start_clear": ["host.hook.periodic.agents.erase_job"],
  // the seats agents erased for good still hold: only the job that erases agents names them
  "chat.unseat_erased": ["host.hook.periodic.agents.erase_job"],
  // was a chat that is gone open to everybody: only for the project that gets a new one in its place
  "chat.was_open": ["host.hook.consumer.projects.new_chat", "host.hook.call.projects.new_chats"],
  // was a yes to a stopped step a pressed button: only for the check before a serious step
  "chat.pressed": ["gate.check"],
  "projects.new_chats": ["host.hook.periodic.agents.erase_job"],
  "tasks.chats_gone": ["host.hook.periodic.agents.erase_job"],
  // an agent that is gone leads nothing: asked before the last lead of a project steps down or is taken off
  // and before an agent is given a seat in a chat that is made again
  "agents.gone": ["projects.members.set", "projects.members.remove", "projects.teammates.remove", "host.hook.call.projects.leaderless", "host.hook.consumer.projects.new_chat", "host.hook.consumer.projects.agent_back", "host.hook.call.projects.new_chats", "host.hook.periodic.projects.finish_begun"],
  "access.strays": ["host.hook.periodic.projects.folder_backfill"],
  "access.tie_back": ["host.hook.periodic.projects.folder_backfill"],
  "files.lies_in": ["host.hook.periodic.projects.folder_backfill"],
  "sites.uses_folders": ["host.hook.periodic.projects.folder_backfill"],
  "mounts.uses_folders": ["host.hook.periodic.projects.folder_backfill"],
  "git.uses_folders": ["host.hook.periodic.projects.folder_backfill"],
  // how many turns each agent has open: only the count behind its Working sign
  "engine.open_turns": ["host.hook.periodic.agents.working_count"],
  // the names on a held card, chosen again for whoever it is passed on to
  "gate.card_for": ["tasks.assign", "tasks.delegate", "tasks.escalate"],
  // which saved key a skill would send where, for the words on an approval card
  "skills.key_sends": ["gate.park", "gate.card_for"],
  // the saved words of an automation's message step: only for the check before a serious step
  "automations.step_words": ["host.hook.call.engine.words_of"],
  "terminal.workspace_revoke": ["projects.members.remove", "projects.teammates.remove"],
  // whoever is taken out of a project manages it no more, also when they made it
  "access.project_taken_out": ["projects.members.remove", "host.hook.consumer.projects.follow_chat"],
  // whom a saved Forum post still has to tell: only what starts the agents and what sends the notices may ask
  "forum.told": ["host.hook.consumer.engine.forum_posted", "host.hook.consumer.notifications.fanout"],
  // terminal_run's new tab, opened in a call of its own so it is committed (and its access resource registered) before the command runs
  "terminal.open_tab": ["terminal.run"],
  // locking a person out, in a call of its own so it is saved before anything that can fail
  "members.lock_out": ["members.suspend", "members.remove"],
  // what is on legal hold is told only to the calls that delete for good (packages/contracts/src/legal-hold.ts), so nobody can use it to find out what is held
  "governance.on_hold": [
    "files.purge",
    "files.folder.purge",
    "files.trash.empty",
    "files.versions_purge",
    "host.hook.call.files.held",
    "host.hook.call.chat.held",
    "host.hook.call.telephony.held",
    "host.hook.call.files.erase_agent",
    "threads.erase",
    "channels.erase",
    "chat.transcript.purge",
    "chat.edit",
    "host.hook.call.chat.erase_agent",
    "records.purge",
    "records.purge_trashed",
    "host.hook.call.records.held",
    "schema.apply",
    "host.hook.periodic.schema.trash_purge",
    "files.move",
    "files.folder.move",
    "files.restore",
    // accepting what an agent proposed moves and deletes files in the same call
    "changesets.approve",
    "telephony.call.erase",
    "telephony.sms.erase",
    "host.hook.call.telephony.sms_held",
    "mail.message.erase",
    "host.hook.call.mail.held",
    "inbox.item.erase",
    "host.hook.call.inbox.held",
    "memory.erase",
    "memory.notes.erase",
    "memory.place.archive",
    "host.hook.call.memory.held",
    "host.hook.call.memory.erase_agent",
    "host.hook.call.memory.owned_held",
    "host.hook.call.chat.fresh_start_clear",
    "host.hook.call.memory.fresh_start_clear",
    ...ERASE_CALLERS,
  ],
  "files.held": ["governance.erase.find", "governance.erase.apply", "telephony.call.erase", "host.hook.call.telephony.held", "memory.notes.erase", "host.hook.call.memory.held"],
  "records.held": ["governance.erase.find", "governance.erase.apply"],
  "inbox.held": [
    "telephony.call.erase",
    "host.hook.call.telephony.held",
    "telephony.sms.erase",
    "host.hook.call.telephony.sms_held",
    "mail.message.erase",
    "host.hook.call.mail.held",
  ],
  "mail.held": ["governance.erase.find", "governance.erase.apply"],
  "telephony.sms_held": ["governance.erase.find", "governance.erase.apply"],
  "memory.held": ["governance.erase.find", "governance.erase.apply"],
  "chat.held": ["governance.erase.find", "governance.erase.apply"],
  "telephony.held": ["governance.erase.find", "governance.erase.apply"],
};
export function guardCall(
  name: string,
  ctx: Pick<Ctx, "origin" | "depth" | "trace"> & { principal?: { kind: string; id: string }; callerCap?: string },
): void {
  if (ERASE_CALL.test(name)) {
    // clearing what a module holds of an agent (F77): only the agents module's erase job, or its preview (which only counts), may ask
    if (ctx.depth < 1 || ctx.callerCap === undefined || !(ERASE_CALLERS as readonly string[]).includes(ctx.callerCap))
      throw fail("permission.no_grant", ctx.trace.traceId, {
        message: "This host call is made only by the call that needs it; it cannot be called from here.",
        details: { call: name },
      });
    return;
  }
  const only = MODULE_PATH_CALL[name];
  if (only) {
    if (ctx.depth < 1 || ctx.callerCap === undefined || !only.includes(ctx.callerCap))
      throw fail("permission.no_grant", ctx.trace.traceId, {
        message: "This host call is made only by the call that needs it; it cannot be called from here.",
        details: { call: name },
      });
    return;
  }
  if (HOST_ONLY_CALL.test(name)) {
    const host = ctx.principal?.kind === SYSTEM_PRINCIPAL.kind && ctx.principal.id === SYSTEM_PRINCIPAL.id;
    if (ctx.origin !== "hook" || ctx.depth !== 0 || !host)
      throw fail("permission.no_grant", ctx.trace.traceId, {
        message: "This is the host's own call; it cannot be called from here.",
        details: { call: name },
      });
    return;
  }
  if (!GUARDED_CALL.test(name)) return;
  if (ctx.origin !== "hook" || ctx.depth !== 0)
    throw fail("permission.no_grant", ctx.trace.traceId, {
      message: "This is a host call for the removal wizard; it cannot be called from here.",
      details: { call: name },
    });
}

/** What a consumer sees of one event. `payload` is `{}` for an event whose payload is sealed. */
export interface HookEvent {
  id: string;
  seq: number;
  name: string;
  /** `entity/entityId` when the event names one */
  subject: string;
  payload: Record<string, unknown>;
  actor: string;
  traceId: string;
  at: number;
  /** the Run whose step made this event, when one did */
  runId?: string;
  /** the device the call that made it came from (the person's computer or phone), when one did */
  device?: string;
  /** the person who caused it has no standing in the Space (a guest): decided by the kernel's snapshot when the event is handed over, never by a call the consumer makes */
  outsider?: boolean;
  /** a program on the server made it, in answer to something else (a journey that moved a record on, a sync), or a session that works in a person's name: who or what was behind that is not known here */
  byServer?: true;
  /** the agent that made the change (none is named for an app from outside that acts as its person), whom it works for and in which chat; no chat when that is not known any more */
  byAgent?: { agentId?: string; person?: string; threadId?: string };
  /** for automations.triggers: what that agent works for (HookRunnerDeps.workOf) */
  workOf?: string[];
  /** An agent made the change in a chat that an automation's Run began: that automation. */
  agentFor?: string;
  /** for agents.news: an agent made the change for a routine or an automation, or in a chat that is not known, so it may have */
  byRoutine?: true;
  /** For such a change: may a file it named in a record open with that record (record-file-lock.ts)? Not there: no. */
  mayOpen?: (fileId: string, folderId?: string) => Promise<boolean>;
  /** True once the server is stopping: a long consumer looks at it between its slices and throws the kept error (routes/errors.ts keptForRestart), so the stop does not wait for the whole job and the next start hands it the same event again. */
  stopping?: () => boolean;
}

export interface ConsumerDef {
  name: string;
  module: string;
  on: readonly string[];
  /** Takes an announcement made by a repair (payload.repair: a record an old build never announced): only a consumer that keeps derived data of the record asks for it. Every other consumer is not told, so an Automation, a webhook, a notification or a watcher never fires for a repair. */
  takesRepair?: boolean;
  /** Consumers that must have come past an event before this one handles it, also when one of them fails or the event was saved in the middle of a round. One that gave up on an event has come past it. */
  after?: readonly string[];
  run(ctx: Ctx, event: HookEvent): Promise<unknown> | unknown;
}
export interface PeriodicDef {
  name: string;
  module: string;
  everyMs: number;
  /** run once as soon as the scheduler starts (a boot check), then every everyMs */ immediate?: boolean;
  /** not spread over the minute with the other jobs (the scheduler's stagger): it runs at its boundary */
  exact?: boolean;
  run(ctx: Ctx): Promise<unknown> | unknown;
}
/** A function a module offers the host to run as that module (`export const hostCalls = { "<module>.<name>": (ctx, input) => ... }`): the host's way to hand work to a module that has no capability for it, with the module's own ctx. */
export interface CallDef {
  name: string;
  module: string;
  run(ctx: Ctx, input: unknown): Promise<unknown> | unknown;
}
export interface ModuleHooks {
  module: string;
  consumers: ConsumerDef[];
  periodic: PeriodicDef[];
  calls?: CallDef[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Read one module's exports into the hooks the host runs. Anything that does not have the shape is ignored (the Tx-style projection consumers, plain helpers). */
export function collectHooks(module: string, ns: Record<string, unknown>): ModuleHooks {
  const out: ModuleHooks = { module, consumers: [], periodic: [], calls: [] };
  if (isRecord(ns["hostCalls"])) {
    for (const [name, run] of Object.entries(ns["hostCalls"]))
      if (typeof run === "function")
        out.calls!.push({ name, module, run: (ctx, input) => (run as (c: Ctx, i: unknown) => unknown)(ctx, input) });
  }
  if (isRecord(ns["consumers"])) {
    for (const [name, def] of Object.entries(ns["consumers"])) {
      if (!isRecord(def) || !Array.isArray(def["on"]) || typeof def["run"] !== "function") continue; // a kernel projection has `mode: "async"` and an object `on`
      const run = def["run"] as (ctx: Ctx, event: HookEvent) => Promise<unknown> | unknown;
      out.consumers.push({
        name,
        module,
        on: (def["on"] as unknown[]).filter((x): x is string => typeof x === "string"),
        ...(def["takesRepair"] === true ? { takesRepair: true } : {}),
        ...(Array.isArray(def["after"]) ? { after: (def["after"] as unknown[]).filter((x): x is string => typeof x === "string") } : {}),
        run: (ctx, event) => run(ctx, event),
      });
    }
  }
  if (isRecord(ns["periodic"])) {
    for (const [name, def] of Object.entries(ns["periodic"])) {
      if (
        !isRecord(def) ||
        typeof def["everyMs"] !== "number" ||
        !(def["everyMs"] > 0) ||
        typeof def["run"] !== "function"
      )
        continue;
      const run = def["run"] as (ctx: Ctx) => Promise<unknown> | unknown;
      out.periodic.push({
        name,
        module,
        everyMs: def["everyMs"],
        ...(def["immediate"] === true ? { immediate: true } : {}),
        ...(def["exact"] === true ? { exact: true } : {}),
        run: (ctx) => run(ctx),
      });
    }
  }
  // the runs module's alerts (P-L6_11), found by the names it exports
  const failed = ns["onRunFailed"],
    sweep = ns["sweepEscalations"];
  if (typeof failed === "function" && !out.consumers.some((c) => c.name === "runs.alerts")) {
    const f = failed as (ctx: Ctx, ev: { runId: string }) => Promise<unknown>;
    out.consumers.push({
      name: "runs.alerts",
      module,
      on: ["run.failed"],
      run: (ctx, ev) => f(ctx, { runId: String(ev.payload["runId"] ?? "") }),
    });
  }
  if (typeof sweep === "function" && !out.periodic.some((p) => p.name === "runs.escalations")) {
    const f = sweep as (ctx: Ctx) => Promise<unknown>;
    out.periodic.push({ name: "runs.escalations", module, everyMs: RUNS_ESCALATION_EVERY_MS, run: (ctx) => f(ctx) });
  }
  return out;
}

/** The events a stored row becomes for a consumer. */
export function toHookEvent(e: StoredEvent): HookEvent {
  let payload: Record<string, unknown> = {};
  if (e.enc === 0) {
    try {
      const v: unknown = JSON.parse(new TextDecoder().decode(e.payload));
      if (isRecord(v)) payload = v;
    } catch {
      /* a payload that is not JSON reads as empty */
    }
  }
  return {
    id: e.id,
    seq: e.seq,
    name: e.type,
    subject: e.entity_id ? `${e.entity ?? ""}/${e.entity_id}` : (e.entity ?? ""),
    payload,
    actor: e.actor,
    traceId: e.trace_id,
    at: e.at,
    ...(e.run_id ? { runId: e.run_id } : {}),
    ...(e.device ? { device: e.device } : {}),
  };
}

/** A person's own call from the app is "user", an app from outside that acts for them "mcp" (named by agentBehind). Any other origin is a program: the server's own work, a sync, or a session that works in a person's name. */
const CALLED: ReadonlySet<string> = new Set(["user", "mcp"]);

/** Who chose what a change holds, when that was an agent. An automation the change starts is then held to what that agent may do. */
function agentBehind(e: StoredEvent, chatOf?: (eventId: string) => string | undefined): HookEvent["byAgent"] {
  const agent = e.actor.startsWith("agt_");
  if (!agent && e.origin !== "mcp") return undefined;
  const person = agent ? e.on_behalf : e.actor;
  const threadId = chatOf?.(e.id);
  return { ...(agent ? { agentId: e.actor } : {}), ...(person ? { person } : {}), ...(threadId ? { threadId } : {}) };
}

export interface LogReader {
  read(q: { after?: number; limit?: number; types?: readonly string[] }): Promise<StoredEvent[]>;
  currentHead(): Promise<{ seq: number }>;
}
export interface HookRunnerDeps {
  space: string;
  now(): number;
  /** time that only goes forward; omitted, the real one */
  elapsed?(): number;
  /** modules.db: the cursors are kept here */
  db: Pick<RawDb, "all" | "run">;
  log: LogReader;
  hooks: readonly ModuleHooks[];
  /** the invoke pipeline */
  invoke: Invoke;
  /** every event name the module's capabilities may emit; a hook may emit these */
  emitsOf(module: string): string[];
  /** one real capability of the module, so the loader's per-module services (ctx.db) are built for the right owner */
  capOf(module: string): CapabilityDef | undefined;
  warn(msg: string, attrs?: Record<string, unknown>): void;
  /** does this actor, a person, stand outside the Space? Answered from the access snapshot. Omitted: nobody does. */
  outsiderOf?(actor: string): boolean;
  /** the chat an agent made this change in (event-chats.ts). Omitted, or not known: no chat is named. */
  chatOfEvent?(eventId: string): string | undefined;
  /** the automation whose Run began this chat, or one it was opened from */
  chatBegunBy?(threadId: string): string | undefined;
  /** What an agent in this chat works for: the chat, each one its work was given out from, and their tasks and goals, as "type/id". */
  workOf?(threadId: string): string[];
  /** is an agent's work in this chat a routine's (work-behind.ts) */
  routineChat?(threadId: string): boolean;
  /** may the file this change of an agent named in a record open with it (record-file-lock.ts)? Omitted: no. */
  mayOpenFile?(eventId: string, fileId: string, folderId?: string): Promise<boolean>;
  /** a line that is not a problem (an event kept for the next start); omitted, it is not logged */
  info?(msg: string, attrs?: Record<string, unknown>): void;
}

export interface HookRunner {
  /** the host-only capabilities and their handlers: add to the daemon's extra caps and handlers */
  caps: CapabilityDef[];
  handlers: Record<string, Handler>;
  /** hooks.caps are not in the loader's registry: this maps one back to the real capability of its module for ctx.db and the other module services */
  serviceCap(cap: CapabilityDef): CapabilityDef;
  consumers: readonly ConsumerDef[];
  periodic: readonly PeriodicDef[];
  /** Give every consumer without a cursor one at the end of the log. Call once after boot. */
  start(): Promise<void>;
  /** Deliver everything committed since each consumer's cursor. Passes never overlap; a call made during a pass runs another when it ends. */
  pump(): Promise<void>;
  /**
   * The server is stopping: no consumer is handed another event (the pass in flight stops after the event it is on), so what commits while the services close stays for the next start, which
   * delivers it from the stored cursor. Answers when the pass in flight has ended. Without this the last passes of a stop handed events to consumers whose service had already gone (the engine, the
   * push port, a mail or calendar host): each answered "not running", the cursor moved past, and a goal's wake-up or a person's message was lost.
   * `boundMs`: answer by then at the latest. A consumer still running at the bound is let go: whatever it answers later is dropped and its cursor is never written, so the next start hands it
   * the same event again (as after a crash), and the stop goes on. What the let-go consumer did is not undone: there is no transaction around ctx.db, so each write it made before the
   * databases closed stays; each write after that is refused (the database is closed); the events it emits are lost (they commit at the end of its call, and the log is closed by then). The next
   * start runs the consumer again on the same event, so a consumer must be safe to run twice on one event (it is at least once, as after a crash).
   */
  close(boundMs?: number): Promise<void>;
  /** Run one periodic job now and answer what it returns. */
  runPeriodic(name: string): Promise<unknown>;
  /** Run a module's hostCall as that module and answer what it returns. */
  /** `as`: run it for that principal (the admin whose action this is), with their authority for anything the call asks of other modules; omitted: as the host. `run` is the Run this call belongs to, so a hold can resume it. */
  call(
    name: string,
    input: unknown,
    as?: { principal: { kind: "person" | "agent" | "service"; id: string }; run?: string; madeFrom?: readonly string[] },
  ): Promise<unknown>;
}

/** What the door asks of everybody who calls, a guest too (invoke.ts): may they know of this chat, run or task? A guest has no view on the Space, so asked for that they would be shut out of the one chat they were let into. The hold questions only an erase of a person asks (MODULE_PATH_CALL) are not here: who may erase has that view already. */
const ASKED_OF_ALL = new Set(["engine.set_word", "engine.touch_word", "agents.gone", "agents.others_own", "gate.card_for", "files.held", "goals.readers", "governance.on_hold", "inbox.held", "chat.agent_beside_me", "chat.channel_sight", "chat.lead_refusal", "chat.may_seat", "chat.sight", "chat.visible_to_me", "forum.readers", "forum.wider", "runs.sight", "runs.shut_to_me", "tasks.sight", "tasks.words_along", "tasks.words_shut", "tasks.would_refuse"]);
const capName = (kind: "consumer" | "periodic" | "call", name: string): string => `host.hook.${kind}.${name}`;

export function createHookRunner(d: HookRunnerDeps): HookRunner {
  d.db.run(
    "CREATE TABLE IF NOT EXISTS host_hook_cursor (name TEXT PRIMARY KEY, seq INTEGER NOT NULL, at INTEGER NOT NULL)",
  );
  const elapsed = d.elapsed ?? realElapsed;
  const consumers = d.hooks.flatMap((h) => h.consumers);
  const periodic = d.hooks.flatMap((h) => h.periodic);
  const caps: CapabilityDef[] = [];
  const handlers: Record<string, Handler> = {};
  const moduleOf = new Map<string, string>();
  const base = (name: string, module: string, permission: string | null = null, level = "view"): CapabilityDef =>
    ({
      name,
      v: 1,
      module,
      summary: "A module hook the host runs",
      permission,
      level,
      resource: { type: "space" },
      idempotency: "natural",
      effects: "write",
      risk: "low",
      emits: d.emitsOf(module),
      examples: [],
      surfaces: {},
      input: {},
      output: {},
      errors: [],
    }) as unknown as CapabilityDef;
  const byConsumer = new Map<string, ConsumerDef>(),
    byPeriodic = new Map<string, PeriodicDef>();
  for (const c of consumers) {
    if (byConsumer.has(c.name)) {
      d.warn("two modules export a consumer with one name; the second is not run", {
        consumer: c.name,
        module: c.module,
      });
      continue;
    }
    byConsumer.set(c.name, c);
    const n = capName("consumer", c.name);
    caps.push(base(n, c.module));
    moduleOf.set(n, c.module);
    handlers[n] = (ctx, input: { event: HookEvent }) => c.run(ctx, { ...input.event, stopping: () => closing });
  }
  for (const p of periodic) {
    if (byPeriodic.has(p.name)) {
      d.warn("two modules export a periodic job with one name; the second is not run", {
        job: p.name,
        module: p.module,
      });
      continue;
    }
    byPeriodic.set(p.name, p);
    const n = capName("periodic", p.name);
    caps.push(base(n, p.module));
    moduleOf.set(n, p.module);
    handlers[n] = (ctx) => p.run(ctx);
  }
  const byCall = new Map<string, CallDef>();
  for (const c of d.hooks.flatMap((h) => h.calls ?? [])) {
    if (byCall.has(c.name)) {
      d.warn("two modules export a host call with one name; the second is not offered", {
        call: c.name,
        module: c.module,
      });
      continue;
    }
    byCall.set(c.name, c);
    const n = capName("call", c.name);
    caps.push(base(n, c.module, GUARDED_CALL.test(c.name) ? GUARDED_CALL_PERMISSION : null, ASKED_OF_ALL.has(c.name) ? "member" : "view"));
    moduleOf.set(n, c.module);
    handlers[n] = (ctx, input: { input: unknown }) => {
      guardCall(c.name, ctx);
      return c.run(ctx, input.input);
    };
  }
  const seed = (extra: Partial<CtxSeed> = {}): CtxSeed => ({
    space: d.space,
    principal: { ...SYSTEM_PRINCIPAL },
    preAuth: true,
    origin: "hook",
    ...extra,
  });

  // Each consumer's cursor, as stored (`saved`) and as far as this process has read (`read`). A delivered event is stored at once, so a crash repeats at most the one in flight. Moving past
  // events a consumer does not take is stored once at the end of a pass, and only when it moved: a crash before that only reads those events again, and a consumer is never handed an event twice
  // for it (an event it takes is stored before the next is read). Before, every consumer wrote its cursor after every page of every pass, moved or not.
  const saved = new Map<string, number>(),
    read = new Map<string, number>();
  const cursor = (name: string): number | undefined => {
    const have = read.get(name);
    if (have !== undefined) return have;
    const r = d.db.all("SELECT seq FROM host_hook_cursor WHERE name = ?", name)[0] as { seq: number } | undefined;
    if (!r) return undefined;
    saved.set(name, Number(r.seq));
    read.set(name, Number(r.seq));
    return Number(r.seq);
  };
  const setCursor = (name: string, seq: number): void => {
    if (abandoned) return; // the stop let a running consumer go: nothing more is stored, the next start reads from what was
    read.set(name, seq);
    if (saved.get(name) === seq) return;
    d.db.run(
      "INSERT INTO host_hook_cursor (name, seq, at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET seq = excluded.seq, at = excluded.at",
      name,
      seq,
      d.now(),
    );
    saved.set(name, seq);
  };
  /** Past events the consumer does not take: kept in memory until the end of the pass. */
  const readPast = (name: string, seq: number): void => {
    read.set(name, seq);
  };
  // Past-event cursors are stored at most this often while the server runs, and always when it stops: with a hundred consumers and a sync moving the head every few milliseconds, a write for each of them after
  // every pass took 2.5 s of a 90 s profile on the firm's server (r38). A later write only moves the cursor further, so a crash before it re-reads events the consumer does not take, never skips one;
  // a delivered event is still stored at once (setCursor).
  const FLUSH_EVERY_MS = 1000;
  let lastFlush = Number.NEGATIVE_INFINITY;
  const flush = (force = false): void => {
    if (abandoned) return;
    const dirty = [...read].filter(([name, seq]) => saved.get(name) !== seq);
    if (dirty.length === 0) return;
    const t = performance.now();
    if (!force && !closing && t - lastFlush < FLUSH_EVERY_MS) return; // coalesced: the next pass, the idle flush or the stop stores the latest
    lastFlush = t;
    if (dirty.length === 1) return setCursor(dirty[0]![0], dirty[0]![1]);
    // one commit for all of them, not one per consumer
    const before = new Map(dirty.map(([name]) => [name, saved.get(name)] as const));
    d.db.run("SAVEPOINT hook_cursors");
    try {
      for (const [name, seq] of dirty) setCursor(name, seq);
      d.db.run("RELEASE hook_cursors");
    } catch (err) {
      d.db.run("ROLLBACK TO hook_cursors");
      d.db.run("RELEASE hook_cursors");
      for (const [name, was] of before) was === undefined ? saved.delete(name) : saved.set(name, was); // not stored after all
      throw err;
    }
  };
  // When the passes go quiet a coalesced write is not left waiting for a pass that may not come for hours (a quiet Space at night): one flush a second after the last pass stores what is still held, so the
  // stored cursors reach the head and whatever reads them (the doctor, the console's lag) does not report consumers that are behind when they are not.
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const armIdleFlush = (): void => {
    if (idleTimer || closing || abandoned) return;
    if (![...read].some(([name, seq]) => saved.get(name) !== seq)) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (running || closing || abandoned) return; // a pass is on (it flushes) or the stop is (it flushes)
      try {
        flush(true);
      } catch (err) {
        d.warn("the consumers' cursors could not be stored while idle", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }, FLUSH_EVERY_MS);
    idleTimer.unref?.();
  };
  const tries = new Map<string, number>();
  /** When a consumer last failed on the event it stands on. */
  const failedAt = new Map<string, number>();
  const kept = new Set<string>();

  async function deliver(c: ConsumerDef, e: StoredEvent): Promise<boolean> {
    const ev = toHookEvent(e);
    if (d.outsiderOf?.(e.actor) === true) ev.outsider = true;
    const byAgent = agentBehind(e, d.chatOfEvent);
    if (!byAgent && !CALLED.has(e.origin ?? "user")) ev.byServer = true;
    if (byAgent) {
      ev.byAgent = byAgent;
      const agentFor = byAgent.threadId ? d.chatBegunBy?.(byAgent.threadId) : undefined;
      if (agentFor) ev.agentFor = agentFor;
      if (c.name === "automations.triggers" && byAgent.threadId && d.workOf) ev.workOf = d.workOf(byAgent.threadId);
      if (c.name === "agents.news" && byAgent.agentId && (agentFor || !byAgent.threadId || d.routineChat?.(byAgent.threadId) !== false)) ev.byRoutine = true;
      const { mayOpenFile } = d;
      if (mayOpenFile) ev.mayOpen = (fileId, folderId) => mayOpenFile(e.id, fileId, folderId);
    }
    // an announcement a repair made for a record an old build never announced is for the access view, the search index and the replicas (they fold it as a projection) and for a consumer that asked for it: nobody else is told
    if (ev.payload["repair"] === true && c.takesRepair !== true) return true;
    inFlight = { consumer: c.name, event: e.type, seq: e.seq };
    try {
      await d.invoke(
        capName("consumer", c.name),
        { event: ev },
        seed({ trace: { traceId: e.trace_id, spanId: "0".repeat(16) }, depth: e.depth + 1 }),
      );
      if (abandoned) return false; // let go by the stop: this answer is dropped, the event is delivered again at the next start
      tries.delete(`${c.name}:${e.seq}`);
      kept.delete(`${c.name}:${e.seq}`);
      failedAt.delete(c.name);
      return true;
    } catch (err) {
      if (abandoned) return false;
      const key = `${c.name}:${e.seq}`;
      // the service the consumer hands work to is stopping: the event is kept (the cursor stays on it, before any later one) and the next start delivers it. Not a failure, so not a try:
      // a shutdown with many passes must never reach MAX_TRIES and skip it.
      if (isKeptForRestart(err)) {
        failedAt.delete(c.name);
        if (!kept.has(key)) {
          kept.add(key);
          // during a stop this is how it should go; while the server runs it means a service stopped under it, and this consumer's events wait behind this one until it comes back
          if (closing)
            d.info?.("a consumer kept an event for the next start", { consumer: c.name, event: e.type, seq: e.seq });
          else
            d.warn(
              "a consumer kept an event for the next start while the server is running: its later events wait behind it",
              { consumer: c.name, event: e.type, seq: e.seq },
            );
        }
        return false;
      }
      const n = (tries.get(key) ?? 0) + 1;
      tries.set(key, n);
      d.warn("a consumer failed on an event", {
        consumer: c.name,
        event: e.type,
        seq: e.seq,
        try: n,
        error: err instanceof Error ? err.message : String(err),
      });
      failedAt.set(c.name, elapsed());
      if (n < MAX_TRIES) return false;
      tries.delete(key);
      failedAt.delete(c.name);
      d.warn("a consumer gave up on an event and skipped it", { consumer: c.name, event: e.type, seq: e.seq });
      return true;
    }
  }

  /** The first of the consumers this one comes after that has not come past the event yet. */
  const notPast = (c: ConsumerDef, seq: number): string | undefined =>
    c.after?.find((name) => byConsumer.has(name) && (cursor(name) ?? seq) < seq);

  const waitedFor = new Set(consumers.flatMap((c) => c.after ?? []));
  /** A consumer others wait for failed a moment ago: it is not tried again yet. */
  const resting = (c: ConsumerDef): boolean =>
    waitedFor.has(c.name) && elapsed() - (failedAt.get(c.name) ?? -Infinity) < RETRY_MS;

  // The newest events any consumer takes, by number and name only. A consumer that finds none of its own here since its cursor has nothing to do, and that costs no question to the log: a hundred consumers each
  // asking it twice, each answer waiting behind a busy server's other work, took 4 s a round after a large company's update, and a message to an agent waited for five such rounds.
  const taken = [...new Set([...byConsumer.values()].flatMap((c) => c.on))];
  let newest: { seq: number; type: string }[] = [],
    newestFrom = Infinity, // `newest` holds every such event after this one ...
    newestTo = -1, // ... up to this one
    asked = false; // since this round began, or began again from the first one: what is saved meanwhile sets `again`, so it is found then
  /** Ask the log once for all consumers. */
  async function lookForNew(): Promise<void> {
    if (asked) return;
    asked = true;
    try {
      const head = (await d.log.currentHead()).seq;
      if (head <= newestTo) return;
      const skip = newestFrom === Infinity || head - newestTo > NEWEST; // too much at once: whoever is behind reads the log itself
      const page = await d.log.read({ after: skip ? head : newestTo, limit: PAGE, types: taken });
      const to = Math.max(head, page.at(-1)?.seq ?? head);
      if (skip || page.length >= PAGE) {
        newest = [];
        newestFrom = to;
      } else {
        for (const e of page) newest.push({ seq: e.seq, type: e.type });
        if (newest.length > NEWEST) newestFrom = newest.splice(0, newest.length - NEWEST).at(-1)!.seq;
      }
      newestTo = to;
    } catch (err) {
      asked = false;
      throw err;
    }
  }
  /** Nothing for this consumer up to `newestTo`, as far as is known without asking. */
  const nothingFor = (c: ConsumerDef, at: number): boolean => {
    if (at < newestFrom) return false;
    for (let i = newest.length - 1; i >= 0 && newest[i]!.seq > at; i--) if (c.on.includes(newest[i]!.type)) return false;
    return true;
  };

  /** One turn of a consumer: "more" when its time was up first, "read" at the end of the log, "stopped" when it waits on an event (a failure, a kept event, the stop), "held" when it waits for a consumer it comes after. */
  async function turnFor(c: ConsumerDef): Promise<"more" | "read" | "stopped" | "held"> {
    let at = cursor(c.name);
    if (at === undefined) return "read"; // start() has not run for it yet
    await lookForNew();
    if (nothingFor(c, at)) {
      if (newestTo > at) readPast(c.name, newestTo);
      return "read";
    }
    const began = elapsed();
    const timeUp = (): boolean => elapsed() - began >= TURN_MS;
    for (;;) {
      // the log is asked only for the events this consumer handles, so a consumer of a rare event does not read every event of the Space (a hundred consumers each reading a backlog of 70,000 was most of the
      // server's CPU after a sync); once it has read to the end, it is at least at the head that was there when the round asked (lookForNew), which is older than this read
      const read = await d.log.read({ after: at, limit: PAGE, types: c.on });
      // Nobody reads past what this round knows of. What was saved since is for the next round, from the first consumer on: this one would otherwise take it before an earlier one, and a notice was cleared
      // before it was filed, and then stayed.
      const page = read.filter((e) => e.seq <= newestTo);
      if (page.length < read.length) again = true;
      if (!page.length) {
        if (newestTo > at) readPast(c.name, newestTo);
        return "read";
      }
      for (const e of page) {
        if (closing) {
          setCursor(c.name, at);
          return "stopped";
        } // stopping: this event and the ones after it are for the next start
        // an erased event (events.compact) has no payload to act on: it is skipped, as the projections skip it
        if (c.on.includes(e.type) && !isErased(e)) {
          const first = notPast(c, e.seq);
          if (first !== undefined) {
            readPast(c.name, at);
            // it only had not been asked since this was saved: one more round. One that is stopped itself is tried again by the next pump, as always: asked again at once it would use up its tries.
            if (!waiting.has(first)) again = true;
            return "held";
          }
          const taken = !resting(c) && (await deliver(c, e));
          inFlight = null;
          if (!taken) {
            setCursor(c.name, Math.max(at, e.seq - 1)); // right before it: whoever comes after this consumer still gets what was saved earlier
            return "stopped";
          } // stop here: this event is tried again on the next pass, before any later one
          at = e.seq;
          setCursor(c.name, at); // a delivered event is recorded at once, so a crash repeats at most the one in flight
          if (waitedFor.has(c.name)) startOver = true;
          if (overBudget()) await yieldTurn();
          if (timeUp()) return "more"; // after a delivery, so every turn gets at least one event further
        } else at = e.seq;
      }
      readPast(c.name, at);
      if (page.length < PAGE) {
        if (newestTo > at) readPast(c.name, newestTo);
        return "read";
      }
      await yieldTurn();
      if (timeUp()) return "more";
    }
  }

  let running: Promise<void> | null = null,
    again = false,
    closing = false,
    abandoned = false,
    startOver = false; // a consumer others wait for has done something in its last turn
  /** The consumers whose last turn ended before the end of the log, on an event they wait with. */
  const waiting = new Set<string>();
  let inFlight: { consumer: string; event: string; seq: number } | null = null;
  const run = (): Promise<void> =>
    asPass(async () => {
      try {
        // a macrotask of its own before the first delivery: the pump is started by the commit of a request, and its first deliveries must not run in that request's turn; it also lets `running` be assigned before the first check, even with nothing to run
        await loopTurn();
        // Always in one order: a consumer has its turn only after every earlier one was asked, and read to the end or stopped on an event. Some rely on it: chat takes the agents of a person who left out of the chat before engine wakes anybody
        // there, notifications.fanout files what notifications.task_closed clears. A long pile only stops every TURN_MS to let the earlier ones take what was saved meanwhile.
        const all = [...byConsumer.values()];
        do {
          again = false;
          asked = false; // every round looks anew: another process may have saved something without a word to this one, and one that is held waits for what an earlier one has not seen
          let stoppedAt = -Infinity;
          let startedAt = elapsed();
          let i = 0;
          while (i < all.length && !closing) {
            const c = all[i]!;
            if (overBudget()) await yieldTurn();
            const how = await turnFor(c);
            if (how === "stopped" || how === "held") waiting.add(c.name);
            else waiting.delete(c.name);
            if (how === "stopped") stoppedAt = Math.max(stoppedAt, failedAt.get(c.name) ?? elapsed()); // the newest failure counts, and a rest does not begin anew because it was looked at
            if (startOver) {
              // What it saved is part of what the others wait for, and this round does not know of it yet: the engine was told that an agent only listens now after it had already woken it for the message that
              // waited. From the first one, so that nobody takes what an earlier one has not seen. It costs one more look per leave, and it ends: each time an event was handled.
              startOver = false;
              flush();
              i = 0;
              startedAt = elapsed();
              again = false;
              asked = false;
            } else if (how !== "more") i++;
            else {
              flush();
              if (again && elapsed() - startedAt >= START_OVER_MS && elapsed() - stoppedAt >= RETRY_MS) {
                i = 0; // something was saved: from the first one again
                startedAt = elapsed();
                again = false;
                asked = false;
              }
            }
          }
          flush();
        } while (again && !closing);
        armIdleFlush();
      } finally {
        running = null;
      } // set in the same tick as the last check of `again`, so a call can never be told "a pass is running" by a pass that has finished
    });

  return {
    caps,
    handlers,
    consumers: [...byConsumer.values()],
    periodic: [...byPeriodic.values()],
    serviceCap(cap) {
      const m = moduleOf.get(cap.name);
      const real = m ? d.capOf(m) : undefined;
      return real ?? cap;
    },
    async start() {
      const head = (await d.log.currentHead()).seq;
      for (const c of byConsumer.values()) if (cursor(c.name) === undefined) setCursor(c.name, head);
    },
    pump() {
      if (closing) return abandoned ? Promise.resolve() : (running ?? Promise.resolve());
      if (running) {
        again = true;
        return running;
      }
      running = run();
      return running;
    },
    close(boundMs) {
      closing = true;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      const pass = running;
      if (!pass && !abandoned) {
        // no pass is running to store what the coalescing held back: store it now, before the database goes
        try {
          flush();
        } catch (err) {
          d.warn("the consumers' cursors could not be stored at the stop", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      if (!pass || abandoned) return Promise.resolve();
      if (boundMs === undefined) return pass;
      return new Promise<void>((done) => {
        const t = setTimeout(() => {
          abandoned = true; // before the stop goes on: from here this pass stores nothing, so no write lands in a database the stop closes
          d.warn(
            "a consumer was still running when the server stopped; it is handed the same event again at the next start",
            { ...(inFlight ?? {}), boundMs },
          );
          done();
        }, boundMs);
        t.unref?.();
        void pass.then(
          () => {
            clearTimeout(t);
            done();
          },
          () => {
            clearTimeout(t);
            done();
          },
        );
      });
    },
    async call(name, input, as) {
      if (!byCall.has(name)) throw new NoHostCall(name);
      const run = typeof as?.run === "string" && as.run !== "" ? as.run : undefined;
      const r = await d.invoke(
        capName("call", name),
        { input },
        as ? seed({ principal: { ...as.principal }, preAuth: false, ...(run ? { run } : {}), ...(as.madeFrom ? { madeFrom: as.madeFrom } : {}) }) : seed(),
      );
      if (r.status !== "ok") throw new Error(`${name} was held`);
      return r.output;
    },
    async runPeriodic(name) {
      if (!byPeriodic.has(name)) throw new Error(`no periodic job named ${name}`);
      const r = await d.invoke(capName("periodic", name), {}, seed());
      return r.status === "ok" ? r.output : undefined;
    },
  };
}
