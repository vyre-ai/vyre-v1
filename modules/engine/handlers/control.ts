// engine control of a running thread and AI incidents (spec 4.14, 4.17, 3.10; ARCH 6.2, 6.4):
//   engine.interrupt, engine.stop, engine.stop_all, engine.set_mode, engine.set_model, engine.switch,
//   engine.incidents.list, engine.incident.get/open/assign/resolve/note.
// The live engine is the TurnEngine bound at boot (projections.boundEngine). A thread that is not open on this host is opened from threads.get first,
// with the mode, model and engine this module saved for its agents. Events are the manifest's, with the caller as `by`.
import { recallPick, rememberPick } from "../last-pick.ts";
import { stopBackground } from "../background.ts";
import { dropSteps } from "../keep-on.ts";
import { moveCommands } from "../../../agent/src/tools/left-running.ts";
import { probePick } from "./extra/models.ts";
import { ensureExtra } from "./extra/schema.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import type { EngineAgent, StoppedBy, ThreadKind } from "../../../agent/src/turn-engine/types.ts";
import { isOthersOwn } from "../../../lib/others-own.ts";
import { isHostService, isSystemCall } from "../../../lib/trust.ts";
import { activeSubNodes } from "../sub-nodes.ts";
import { holdOff, holdOn } from "../spend-hold.ts";
import { noteHandoff } from "../context.ts";
import { messageArrival } from "../message-arrival.ts";
import { engineThreadOf } from "../thread-open.ts";
import type { ThreadGet } from "../thread-open.ts";
import { modelName } from "../model-fallback.ts";
import { actorOf, boundEngine, engineIfBound, ensure, mintId, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";

type Row = Record<string, unknown>;
const rows = (ctx: EngineCtx, sql: string, ...args: unknown[]): Row[] => ctx.db.all(sql, ...args) as Row[];
const orUndef = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));

interface ThreadOut {
  thread: {
    threadId: string;
    kind?: string;
    starter?: string;
    agents: Array<{
      agentId: string;
      mode: "lead" | "listen";
      model?: string;
      provider?: string;
      effort?: string;
      accountRef?: string;
      watches?: boolean;
    }>;
  };
}

const KINDS = new Set<string>(["chat", "channel", "thread", "ask", "run", "helper", "console"]);
const DRIVER_TITLE: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  google: "Google",
  xai: "xAI",
  opencode_go: "OpenCode Go",
  local: "a local model",
  claude_code: "Claude Code",
  codex: "Codex",
  grok: "Grok",
};

interface AgentState {
  mode: string | null;
  model: string | null;
  provider: string | null;
  effort: string | null;
  accountRef: string | null;
  engine: string | null;
}

export function stateOf(ctx: EngineCtx, threadId: string, agentId: string): AgentState | null {
  const r = rows(ctx, "SELECT * FROM engine_agent_state WHERE thread_id = ? AND agent_id = ?", threadId, agentId)[0];
  if (!r) return null;
  const s = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
  return {
    mode: s(r["mode"]),
    model: s(r["model"]),
    provider: s(r["provider"]),
    effort: s(r["effort"]),
    accountRef: s(r["account_ref"]),
    engine: s(r["engine"]),
  };
}

function saveState(ctx: EngineCtx, threadId: string, agentId: string, patch: Partial<AgentState>): AgentState {
  const cur = stateOf(ctx, threadId, agentId) ?? {
    mode: null,
    model: null,
    provider: null,
    effort: null,
    accountRef: null,
    engine: null,
  };
  const next: AgentState = { ...cur, ...patch };
  ctx.db.run(
    `INSERT OR REPLACE INTO engine_agent_state (thread_id, agent_id, mode, model, provider, effort, account_ref, engine, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    threadId,
    agentId,
    next.mode,
    next.model,
    next.provider,
    next.effort,
    next.accountRef,
    next.engine,
    ctx.now(),
  );
  return next;
}

/** What is kept here about an agent's model and account, chat by chat. Only for the server's own work. */
export function picksOf(ctx: EngineCtx, i: { agentId: string }): { picks: { threadId: string; model: string | null; accountRef: string | null }[] } {
  if (!isHostService(ctx.principal)) raise(ctx, "permission.no_grant", "Only the server does this.", { reason: "host_only" });
  ensure(ctx.db);
  return { picks: rows(ctx, "SELECT thread_id AS threadId, model, account_ref AS accountRef FROM engine_agent_state WHERE agent_id = ?", i.agentId) as { threadId: string; model: string | null; accountRef: string | null }[] };
}

/** These accounts and models were picked here by somebody who may not: the kept copy goes, and that of an open chat. Only for the server's own work, and only what is named. */
export function forgetPicks(ctx: EngineCtx, i: { threadId: string; agentId: string; accounts: string[]; models: string[] }): { ok: true } {
  if (!isHostService(ctx.principal)) raise(ctx, "permission.no_grant", "Only the server does this.", { reason: "host_only" });
  ensure(ctx.db);
  for (const ref of i.accounts) ctx.db.run("UPDATE engine_agent_state SET account_ref = NULL WHERE thread_id = ? AND agent_id = ? AND account_ref = ?", i.threadId, i.agentId, ref);
  for (const model of i.models)
    ctx.db.run("UPDATE engine_agent_state SET model = NULL, provider = NULL, effort = NULL, engine = NULL WHERE thread_id = ? AND agent_id = ? AND model = ?", i.threadId, i.agentId, model);
  const engine = engineIfBound();
  try {
    const open = engine?.agents(i.threadId).find((a) => a.id === i.agentId);
    if (open)
      engine!.setAgent(i.threadId, i.agentId, {
        ...(open.accountRef !== undefined && i.accounts.includes(open.accountRef) ? { accountRef: null } : {}),
        ...(open.model !== undefined && i.models.includes(open.model) ? { model: null, effort: null } : {}),
      });
  } catch (e) {
    if (!(e instanceof RangeError)) throw e; // not open here: it opens from what is kept
  }
  return { ok: true };
}

/** Who leads this chat was picked in the chat: what was kept here about it no longer counts. Models and accounts stay. */
export function forgetModes(ctx: EngineCtx, threadId: string): void {
  ensure(ctx.db);
  ctx.db.run("UPDATE engine_agent_state SET mode = NULL WHERE thread_id = ?", threadId);
}

/**
 * Open the thread in the engine if this host has not yet, from threads.get plus what this module saved for its agents. A private chat answers only to its people, so a job that runs as the host (recovery,
 * a wake, a Gate answer) passes `read`, a way to ask as the person the turn is for; without it the caller's own access decides.
 */
export async function open(
  ctx: EngineCtx,
  threadId: string,
  read?: (threadId: string) => Promise<unknown>,
): Promise<TurnEngine> {
  ensure(ctx.db);
  const engine = boundEngine(ctx);
  try {
    engine.agents(threadId);
    return engine;
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  const built = await threadNow(ctx, threadId, read);
  try {
    engine.openThread(built);
  } catch (e) {
    if (!(e instanceof RangeError) || !/already open/.test(e.message)) throw e;
  } // opened meanwhile by the bridge: the same thread
  return engine;
}

/** The thread as the chat has it now, in the engine's own shape. */
async function threadNow(
  ctx: EngineCtx,
  threadId: string,
  read?: (threadId: string) => Promise<unknown>,
): Promise<Awaited<ReturnType<typeof engineThreadOf>>> {
  let out: ThreadOut;
  try {
    out = (await (read
      ? read(threadId).catch(() => ctx.call("threads.get", { threadId }))
      : ctx.call("threads.get", { threadId }))) as ThreadOut;
  } catch {
    raise(ctx, "validation.not_found", "There is no such conversation.", { threadId });
  }
  const t = out.thread;
  const kind: ThreadKind = t.kind !== undefined && KINDS.has(t.kind) ? (t.kind as ThreadKind) : "thread";
  // the same thread the bridge builds for a new message (thread-open.ts): whichever opens it first, the agents carry their model, name, settings, outside flag and task lead
  const reading = (cap: string, input: unknown): Promise<unknown> =>
    read && cap === "threads.get"
      ? read((input as { threadId: string }).threadId)
      : ctx.call(cap as never, input as never);
  return engineThreadOf({
    threadId,
    got: out as unknown as ThreadGet,
    read: reading,
    kind,
    starter: actorOf(ctx),
    agentInfo: (agentId) =>
      ctx
        .call("agents.get", { agentId })
        .then((r) => (r as { agent?: { model?: string; runtime?: string } } | null)?.agent ?? null),
    saved: (agentId) => stateOf(ctx, threadId, agentId),
  });
}

/** An agent of an open chat. One that joined since the engine opened it is let in here: the bridge reads newcomers only at the next message, and a choice made for one before that must hold. */
async function agentIn(ctx: EngineCtx, engine: TurnEngine, threadId: string, agentId: string): Promise<EngineAgent | undefined> {
  const find = (): EngineAgent | undefined => engine.agents(threadId).find((a) => a.id === agentId);
  const known = find();
  if (known) return known;
  const joined = (await threadNow(ctx, threadId)).agents.find((a) => a.id === agentId);
  if (!joined) return undefined;
  if (!find()) {
    engine.engage(threadId, joined);
    if (joined.mode === "lead") engine.setMode(threadId, agentId, "lead"); // engage alone never takes the lead from another
  }
  return find();
}

/** engine.drop_queued: a message waiting behind a running turn is taken out of the queue, so it can be edited and sent again. Nothing happens to a message whose turn has already started. */
export async function dropQueued(
  ctx: EngineCtx,
  input: { threadId: string; messageId: string },
): Promise<{ dropped: boolean }> {
  const engine = await open(ctx, input.threadId);
  await messageArrival(ctx, input.threadId, input.messageId);
  const n = engine.dropQueued(input.threadId, input.messageId);
  // an answer that got lost on the way back is asked again: "already out" must not read as "already read"
  return { dropped: n > 0 || engine.droppedUnread(input.threadId, input.messageId) };
}

// ---- interrupt, stop, stop_all

export async function interrupt(
  ctx: EngineCtx,
  input: { threadId: string; messageId?: string },
): Promise<{ queued: boolean }> {
  return { queued: (await cutIn(ctx, input, { pressed: true })).queued };
}

/** Cut the running turns and put the message first. `pressed`: a Stop, which also ends what the agent left running in the background. */
async function cutIn(
  ctx: EngineCtx,
  input: { threadId: string; messageId?: string },
  how: { pressed?: true },
): Promise<{ queued: boolean; cut: number }> {
  const engine = await open(ctx, input.threadId);
  if (input.messageId !== undefined) await messageArrival(ctx, input.threadId, input.messageId);
  let r;
  try {
    const reach = stopReach(ctx, undefined, true);
    r = await engine.interrupt(input.threadId, input.messageId, stopperOf(ctx), reach.askedBy, reach.ownOnly);
  } catch (e) {
    if (e instanceof RangeError)
      raise(ctx, "validation.not_found", "There is no such message in this conversation.", {
        messageId: input.messageId,
      });
    throw e;
  }
  const by = actorOf(ctx);
  for (const c of r.cancelled)
    ctx.emit("turn.cancelled", input.threadId, {
      turnId: c.turnId,
      threadId: input.threadId,
      agentId: c.agentId,
      by,
      ...how,
    });
  const queue = engine.queue(input.threadId);
  for (const qseq of r.qseqs) {
    const row = queue.find((q) => q.qseq === qseq);
    if (!row) continue;
    ctx.emit("turn.queued", input.threadId, {
      threadId: input.threadId,
      agentId: row.agentId,
      kind: row.kind,
      qseq,
      ...(row.messageId === null ? {} : { messageId: row.messageId }),
    });
  }
  return { queued: r.queued, cut: r.cancelled.length };
}

/**
 * Send now (with the waiting message) and Move to background (without one). The commands the agents wait for go on by themselves; the call of each answers at once, and that is where a waiting message joins the
 * turn. Nothing to move, or a message that can not join: Send now cuts in and the message is answered next, and what already runs in the background goes on. The answer says which of these happened.
 */
export async function moveToBackground(
  ctx: EngineCtx,
  input: { threadId: string; agentId?: string; messageId?: string },
): Promise<{ how: "moved" | "cut_in" | "nothing"; moved: number }> {
  const engine = await open(ctx, input.threadId);
  const reach = stopReach(ctx, input.agentId, input.agentId === undefined);
  if (reach.none) return { how: "nothing", moved: 0 };
  const askedBy = reach.askedBy === undefined ? {} : { askedBy: reach.askedBy };
  if (input.messageId === undefined) {
    const n = (await moveCommands(input.threadId, { ...askedBy, ...(reach.agentId === undefined ? {} : { agentId: reach.agentId }) })).length;
    return { how: n > 0 ? "moved" : "nothing", moved: n };
  }
  await messageArrival(ctx, input.threadId, input.messageId);
  const readers = engine.readsNext(input.threadId, input.messageId).filter((a) => reach.agentId === undefined || a === reach.agentId);
  const moved = (await Promise.all(readers.map((agentId) => moveCommands(input.threadId, { ...askedBy, agentId })))).flat().length;
  if (moved > 0) return { how: "moved", moved };
  const { cut } = await cutIn(ctx, { threadId: input.threadId, messageId: input.messageId }, {});
  return { how: cut > 0 ? "cut_in" : "nothing", moved: 0 };
}

/**
 * Whose turns a Stop may reach (lead ruling, 14 Nov 2026). A member of the chat may stop any agent's turn in it: a shared brake, and the event records who pressed it. A guest (no View on the Space)
 * may stop only a turn they asked for, and their Stop all stops only their own turns. An agent may stop its own turn; another agent's turn only when the person it acts for could, so an agent
 * working for a guest reaches only that guest's turns. An agent that names nobody stops itself.
 */
/** A guest is a person (or an agent for one) without View on the Space. The host itself (svc_host, the app stopping turns for an update) is no guest: it has no Space role to hold, and reaches every turn. Any other service is judged like anyone. */
function isGuest(ctx: EngineCtx): boolean {
  return (
    !isHostService(ctx.principal) &&
    ctx.authorize({ perm: null, level: "view" }, { type: "space", id: ctx.space }).effect !== "allow"
  );
}

/** Who presses: an agent, a guest (no View on the Space) or a person. Said on the stopped turn, so the chat can name them. */
function stopperOf(ctx: EngineCtx): StoppedBy {
  if (ctx.principal.kind === "agent") return { id: ctx.principal.id, kind: "agent" };
  return { id: actorOf(ctx), kind: isGuest(ctx) ? "guest" : "person" };
}

/** Is this thread a helper that the calling agent started (its parent chat's helper line was posted by this agent)? Read from the helper's recorded parent, never from sharing a thread. */
async function ownsHelper(ctx: EngineCtx, threadId: string): Promise<boolean> {
  if (ctx.principal.kind !== "agent") return false;
  try {
    const t = (
      (await ctx.call("threads.get", { threadId })) as {
        thread?: { kind?: string; parentThreadId?: string; parentMessageId?: string };
      }
    ).thread;
    if (t?.kind !== "helper" || t.parentThreadId === undefined || t.parentMessageId === undefined) return false;
    const m = (
      (await ctx.call("chat.message.get", { threadId: t.parentThreadId, messageId: t.parentMessageId })) as {
        message?: { author?: { kind?: string; id?: string } };
      }
    ).message;
    return m?.author?.kind === "agent" && m.author.id === ctx.principal.id;
  } catch {
    return false;
  }
}

function stopReach(
  ctx: EngineCtx,
  agentId: string | undefined,
  all: boolean,
  anyAgent = false,
  ownHelper = false,
): { agentId?: string; askedBy?: string; none?: true; ownOnly?: string } {
  const self = ctx.principal.kind === "agent" ? ctx.principal.id : undefined;
  // an agent with no person behind it (a routine's or an Automation's turn) reaches only its own turn, whatever its role could see
  if (self !== undefined && ctx.actingFor === undefined) {
    if (ownHelper) return { ...(agentId === undefined ? {} : { agentId }) }; // the helper it started: every turn in that thread
    if (!all && agentId !== undefined && agentId !== self) return { none: true };
    return { agentId: self, ownOnly: self };
  }
  const target = all ? undefined : (agentId ?? (anyAgent ? undefined : self));
  if (!all && self !== undefined && target === self) return { agentId: self }; // its own turn, whoever asked it
  const guest = isGuest(ctx);
  return { ...(target === undefined ? {} : { agentId: target }), ...(guest ? { askedBy: actorOf(ctx) } : {}) };
}

const isHelper = (ctx: EngineCtx, threadId: string): Promise<boolean> =>
  ctx.call("threads.get", { threadId }).then(
    (r) => (r as { thread?: { kind?: string } }).thread?.kind === "helper",
    () => false,
  );

async function stopWith(
  ctx: EngineCtx,
  threadId: string,
  o: { agentId?: string; all: boolean; reason?: "update"; anyAgent?: boolean; keepWaiting?: boolean },
): Promise<{ stopped: number }> {
  const engine = await open(ctx, threadId);
  const own = ctx.principal.kind === "agent" && ctx.actingFor === undefined ? await ownsHelper(ctx, threadId) : false;
  const { none, ownOnly, ...reach } = stopReach(ctx, o.agentId, o.all, o.anyAgent === true, own);
  if (none) return { stopped: 0 }; // the same answer as nothing running
  // before the engine is told, so nothing looks at an open step between the two
  if (!o.reason) dropSteps(ctx.db, threadId, { ...((ownOnly ?? reach.agentId) === undefined ? {} : { agentId: ownOnly ?? reach.agentId }), ...(reach.askedBy === undefined ? {} : { person: reach.askedBy }) });
  const r = await engine.stop(threadId, {
    ...reach,
    ...(o.reason ? {} : { by: stopperOf(ctx) }), // an app stopping its turns for an update is the system's
    clearQueue: o.all && ownOnly === undefined, // Stop all from an agent with no person behind it stops that agent only
    ...(o.keepWaiting ? { keepQueued: true } : {}),
    ...(o.reason ? { reason: o.reason } : {}),
  });
  const by = actorOf(ctx);
  // a person's Stop is pressed; the app stopping its turns for an update is not (its terminal commands outlive the app), and says why
  const why = o.reason ? { reason: o.reason } : { pressed: true };
  for (const c of r.stopped)
    ctx.emit("turn.cancelled", threadId, { turnId: c.turnId, threadId, agentId: c.agentId, by, ...why });
  for (const c of r.released)
    ctx.emit("turn.cancelled", threadId, { turnId: c.turnId, threadId, agentId: c.agentId, by, ...why });
  // helpers and jobs the engine left running in the background after its turn are stopped with the rest, only that agent's when one was named (a guest's Stop reaches only turns they asked for, never the chat's background work)
  const background = reach.askedBy === undefined && o.reason === undefined ? await stopBackground(threadId, reach.agentId) : 0;
  // a helper that is stopped takes its own helpers with it, so none reports back and wakes it again. Never from the chat itself: its helpers go on unless Stop all is pressed there.
  let under = 0;
  if (!o.reason && reach.askedBy === undefined && (await isHelper(ctx, threadId))) {
    const list = (await ctx.call("chat.helpers.list", { threadId }).catch(() => ({ helpers: [] }))) as { helpers: Array<{ threadId: string }> };
    for (const h of list.helpers) under += (await stopWith(ctx, h.threadId, { all: false, anyAgent: true }).catch(() => ({ stopped: 0 }))).stopped;
  }
  return { stopped: r.stopped.length + r.released.length + r.dropped.length + (r.starting ?? 0) + background + under }; // a turn marked while starting counts: it will not run
}

/** Stop one agent working in a thread (its running turn, its parked turns, and its queued turns unless `keepWaiting`). Without an agent, the turn that is running. */
export const stop = (ctx: EngineCtx, input: { threadId: string; agentId?: string; keepWaiting?: boolean }): Promise<{ stopped: number }> =>
  stopWith(ctx, input.threadId, { ...(input.agentId === undefined ? {} : { agentId: input.agentId }), ...(input.keepWaiting ? { keepWaiting: true } : {}), all: false });

/** Stop whatever runs in a thread whose agents are not named by the caller (a helper's own thread): the person rule decides whose turns it reaches. */
export const stopRunning = (ctx: EngineCtx, input: { threadId: string }): Promise<{ stopped: number }> =>
  stopWith(ctx, input.threadId, { all: false, anyAgent: true });

/** Stop every agent working in the thread: the running turn, everything queued, everything parked. */
export const stopAll = (ctx: EngineCtx, input: { threadId: string; reason?: "update" }): Promise<{ stopped: number }> =>
  stopWith(ctx, input.threadId, { all: true, ...(input.reason === "update" ? { reason: "update" as const } : {}) });

// ---- set_mode, set_model, switch

/** The model and account an agent of a chat runs on: what was picked for it here, else what it started with. */
export async function runsOn(
  ctx: EngineCtx,
  threadId: string,
  agentId: string,
): Promise<{ model?: string; accountRef?: string }> {
  const engine = await open(ctx, threadId);
  const agent = engine.agents(threadId).find((a) => a.id === agentId);
  const saved = stateOf(ctx, threadId, agentId);
  const model = saved?.model ?? agent?.model;
  const accountRef = saved?.accountRef ?? agent?.accountRef;
  return { ...(model === undefined ? {} : { model }), ...(accountRef === undefined ? {} : { accountRef }) };
}

/** The model of the agent's last finished answer in the chat, without the vendor's date stamp or window tag. */
export function ranOn(ctx: EngineCtx, threadId: string, agentId: string): string | undefined {
  const [last] = rows(
    ctx,
    "SELECT model FROM engine_turns WHERE thread_id = ? AND agent_id = ? AND state = 'completed' AND model != '' ORDER BY started_at DESC LIMIT 1",
    threadId,
    agentId,
  );
  return last ? String(last["model"]).replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "") : undefined;
}

export async function setMode(
  ctx: EngineCtx,
  input: { threadId: string; agentId: string; mode: "lead" | "listen" },
): Promise<{ mode: "lead" | "listen"; leadAgentId: string | null }> {
  const engine = await open(ctx, input.threadId);
  const before = new Map(engine.agents(input.threadId).map((a) => [a.id, a.mode] as const));
  await agentIn(ctx, engine, input.threadId, input.agentId); // after `before`: a newcomer who leads takes the lead from another, and that is saved too
  try {
    engine.setMode(input.threadId, input.agentId, input.mode);
  } catch (e) {
    if (e instanceof RangeError)
      raise(ctx, "validation.not_found", "That agent is not in this conversation.", { agentId: input.agentId });
    throw e;
  }
  const agents = engine.agents(input.threadId);
  // The engine demoted the previous lead; save every mode that changed, so a reopened thread has the same single lead.
  for (const a of agents) {
    if (a.id === input.agentId || before.get(a.id) !== a.mode) saveState(ctx, input.threadId, a.id, { mode: a.mode });
  }
  ctx.emit("agent.mode_changed", input.threadId, {
    threadId: input.threadId,
    agentId: input.agentId,
    mode: input.mode,
    by: actorOf(ctx),
  });
  return { mode: input.mode, leadAgentId: agents.find((a) => a.mode === "lead")?.id ?? null };
}

const EFFORTS = ["low", "medium", "high", "max"] as const;
type ChosenEffort = (typeof EFFORTS)[number];
const isChosenEffort = (v: unknown): v is ChosenEffort =>
  typeof v === "string" && (EFFORTS as readonly string[]).includes(v);

interface ModelEffortRow {
  model?: string;
  alias?: string;
  provider?: string;
  efforts?: string[];
  defaultEffort?: string;
}

/** The levels the new model knows, and its default when that is one this UI can show. Reads the same list the menu shows, without starting a check. */
async function effortsOfModel(
  ctx: EngineCtx,
  model: string,
  provider: string | undefined,
): Promise<{ levels: ChosenEffort[]; defaultEffort?: ChosenEffort } | null> {
  try {
    const out = (await ctx.call("engine.models.list", { probe: false })) as { models?: ModelEffortRow[] };
    const rows = (out.models ?? []).filter((r) => r.model === model || r.alias === model);
    const row = rows.find((r) => provider === undefined || r.provider === provider) ?? rows[0];
    if (row === undefined) return null;
    const levels = EFFORTS.filter((e) => (row.efforts ?? []).includes(e));
    return {
      levels,
      ...(isChosenEffort(row.defaultEffort) && levels.includes(row.defaultEffort)
        ? { defaultEffort: row.defaultEffort }
        : {}),
    };
  } catch (e) {
    ctx.log.warn("model efforts were not read", { model, error: e instanceof Error ? e.message : "unknown" });
    return null;
  }
}

function providerFor(model: string): string | undefined {
  const m = model.toLowerCase();
  if (m.startsWith("claude")) return "anthropic";
  if (m.startsWith("gpt") || /^o\d/.test(m)) return "openai";
  if (m.startsWith("gemini")) return "google";
  if (m.startsWith("grok")) return "xai";
  if (m.includes("/")) return "openrouter";
  return undefined;
}

/** What an agent answers with is for its own person when it is somebody's Assistant or outside agent. Asked here too and not only by the chat: the engine keeps its own copy of the pick. */
async function refuseOthersOwn(ctx: EngineCtx, agentId: string): Promise<void> {
  if (await isOthersOwn(ctx, agentId)) raise(ctx, "validation.not_found", "That agent does not exist.", { agentId });
}

export async function setModel(
  ctx: EngineCtx,
  input: {
    threadId: string;
    agentId: string;
    model?: string;
    provider?: string;
    effort?: "low" | "medium" | "high" | "max";
    accountRef?: string;
  },
): Promise<{ model: string; provider: string; effort?: "low" | "medium" | "high" | "max"; accountRef?: string }> {
  const engine = await open(ctx, input.threadId);
  await refuseOthersOwn(ctx, input.agentId);
  const agent = await agentIn(ctx, engine, input.threadId, input.agentId);
  if (!agent) raise(ctx, "validation.not_found", "That agent is not in this conversation.", { agentId: input.agentId });
  const saved = stateOf(ctx, input.threadId, input.agentId);
  const model = input.model ?? saved?.model ?? agent.model;
  if (model === undefined || model === null)
    raise(ctx, "validation.precondition_failed", "Pick a model first.", { agentId: input.agentId });
  const provider =
    input.provider ?? (input.model === undefined ? (saved?.provider ?? undefined) : undefined) ?? providerFor(model);
  if (provider === undefined)
    raise(ctx, "validation.precondition_failed", "Name the provider for this model.", { model });
  const currentEffort = isChosenEffort(saved?.effort)
    ? saved.effort
    : isChosenEffort(agent.effort)
      ? agent.effort
      : undefined;
  let effort: ChosenEffort | undefined;
  if (input.effort !== undefined) effort = input.effort;
  else if (input.model !== undefined) {
    // A new model may not know the old level: keep it only when it does, else the model's own default, else none.
    const known = await effortsOfModel(ctx, model, provider);
    effort =
      currentEffort !== undefined && known?.levels.includes(currentEffort)
        ? currentEffort
        : known?.defaultEffort;
  } else effort = currentEffort;
  const effortChanged = effort !== currentEffort;
  const accountRef = input.accountRef ?? saved?.accountRef ?? agent.accountRef;
  // The chat row is what every turn reads (also after a restart): the account that pays, the model, and how hard it thinks are written there too, with who picked them. First, so a refused pick is never shown as in use.
  if (input.accountRef !== undefined || input.model !== undefined || input.effort !== undefined)
    await ctx.call("threads.agent.configure", {
      threadId: input.threadId,
      agentId: input.agentId,
      ...(input.accountRef === undefined ? {} : { accountRef: input.accountRef }),
      ...(input.model === undefined ? {} : { model, provider }),
      ...(input.effort !== undefined || effortChanged ? { effort: effort ?? null } : {}),
    });
  engine.setAgent(input.threadId, input.agentId, {
    model,
    ...(accountRef === undefined ? {} : { accountRef }),
    effort: effort ?? null,
  });
  saveState(ctx, input.threadId, input.agentId, {
    model,
    provider,
    effort: effort ?? null,
    accountRef: accountRef ?? null,
  });
  ctx.emit("agent.model_changed", input.threadId, {
    threadId: input.threadId,
    agentId: input.agentId,
    model,
    provider,
    by: actorOf(ctx),
  });
  // a person's own pick is remembered, for Settings and for the walk back when a model is gone (last-pick.ts)
  // a model picked now is checked now, within the background check's cap or not (model-health.ts)
  if (input.model !== undefined) void probePick(ctx, model);
  if (input.model !== undefined && ctx.principal.kind === "person")
    rememberPick(ctx.db, ctx.principal.id, input.agentId, { model, provider, effort: effort ?? null }, ctx.now());
  return {
    model,
    provider,
    ...(effort === undefined ? {} : { effort }),
    ...(accountRef === undefined ? {} : { accountRef }),
  };
}

/** What this person last picked in a chat, any agent, for Settings > Your AI. It does not move a new chat: each agent answers with its own model. Nothing when they have not picked yet. */
export async function lastPickGet(ctx: EngineCtx): Promise<{ provider?: string; model?: string; effort?: string }> {
  const pick = recallPick(ctx.db, actorOf(ctx), "*");
  return pick
    ? {
        model: pick.model,
        ...(pick.provider ? { provider: pick.provider } : {}),
        ...(pick.effort ? { effort: pick.effort } : {}),
      }
    : {};
}

/** Rolling handoff: the new engine starts from the summary and the last turns (spec 4.14). The summary itself is the transcript module's. */
const HANDOFF_TURNS = 20;

/**
 * Does an account the asker may use serve the target? The named account when one is given; otherwise an account of the target's engine that works, or a model list row (the Space key's models, an API
 * key's) that is allowed. Accounts that cannot be read leave the switch as it was: the turn then says what is wrong.
 */
async function someoneServes(
  ctx: EngineCtx,
  input: { driver: string; model: string; accountRef?: string },
): Promise<boolean> {
  let accounts: Array<{ ref: string; driver: string; status: string; aliases?: string[] }>;
  try {
    accounts = ((await ctx.call("engine.accounts.list", {})) as { accounts?: typeof accounts }).accounts ?? [];
  } catch {
    return true;
  }
  const usable = accounts.filter((a) => a.status !== "expired" && a.status !== "failed");
  if (input.accountRef !== undefined)
    return usable.some((a) => a.ref === input.accountRef || (a.aliases ?? []).includes(input.accountRef as string));
  if (usable.some((a) => a.driver === input.driver)) return true;
  try {
    const rows =
      (
        (await ctx.call("engine.models.list", {})) as {
          models?: Array<{ model: string; alias?: string; allowed: boolean }>;
        }
      ).models ?? [];
    return rows.some((m) => m.allowed && (m.model === input.model || m.alias === input.model));
  } catch {
    return true;
  }
}

export async function switchEngine(
  ctx: EngineCtx,
  input: {
    threadId: string;
    agentId?: string;
    driver: string;
    model: string;
    provider?: string;
    effort?: "low" | "medium" | "high" | "max";
    accountRef?: string;
  },
): Promise<{ engine: string; model: string; quietLine: string; handoffTurns: number }> {
  const engine = await open(ctx, input.threadId);
  const agents = engine.agents(input.threadId);
  const agentId = input.agentId ?? agents.find((a) => a.mode === "lead")?.id;
  if (agentId === undefined)
    raise(ctx, "validation.precondition_failed", "Name the agent to switch; nobody leads this conversation.", {
      threadId: input.threadId,
    });
  await refuseOthersOwn(ctx, agentId);
  const agent = await agentIn(ctx, engine, input.threadId, agentId);
  if (!agent) raise(ctx, "validation.not_found", "That agent is not in this conversation.", { agentId });
  const paused = rows(ctx, "SELECT paused FROM engine_spend_state WHERE id = ?", "space")[0];
  if (paused && Number(paused["paused"]) === 1)
    raise(ctx, "permission.limit", "AI spend is paused in this Space.", { reason: "spend_paused" });
  const saved = stateOf(ctx, input.threadId, agentId);
  const provider =
    input.provider ?? providerFor(input.model) ?? (DRIVER_TITLE[input.driver] ? input.driver : "openrouter");
  const accountRef = input.accountRef ?? saved?.accountRef ?? agent.accountRef;
  // A chat is never left switched to something that cannot answer: with no account the asker may use serving the target, the switch is refused up front, in words.
  if (!(await someoneServes(ctx, input))) {
    const what = modelName(input.model);
    const sub = ["claude_code", "codex", "grok"].includes(input.driver);
    raise(
      ctx,
      "validation.precondition_failed",
      `No account here can run ${what}. Add ${sub ? `a ${DRIVER_TITLE[input.driver] ?? input.driver} sign-in` : `${/^[aeiou]/i.test(DRIVER_TITLE[input.driver] ?? "") ? "an" : "a"} ${DRIVER_TITLE[input.driver] ?? input.driver} key`} in Vault.`,
      { reason: "no_account_serves", model: input.model, driver: input.driver },
    );
  }
  const done = engine.turns(input.threadId).filter((t) => t.state === "completed").length;
  const handoffTurns = Math.min(HANDOFF_TURNS, done);
  const to = DRIVER_TITLE[input.driver] ?? input.driver;
  const quietLine =
    handoffTurns === 0
      ? `Switched to ${to}`
      : `Switched to ${to}, picked up from the summary and the last ${handoffTurns === 1 ? "turn" : `${handoffTurns} turns`}`;
  const from = saved?.engine ?? agent.model ?? "default";
  engine.setAgent(input.threadId, agentId, { model: input.model, ...(accountRef === undefined ? {} : { accountRef }) });
  saveState(ctx, input.threadId, agentId, {
    model: input.model,
    provider,
    engine: input.driver,
    effort: input.effort ?? saved?.effort ?? null,
    accountRef: accountRef ?? null,
  });
  // A real handoff: bring the rolling summary up to date, then tell the new engine's first turn where it is taking over from.
  let summary = "";
  try {
    await ctx.call("chat.transcript.summarize", {
      threadId: input.threadId,
      idempotencyKey: `switch:${ctx.trace.traceId}`,
    });
    summary = String(
      ((await ctx.call("chat.transcript.summary", { threadId: input.threadId })) as { summary?: string }).summary ?? "",
    );
  } catch {
    /* a switch without a summary still carries the recent turns */
  }
  noteHandoff(
    input.threadId,
    `This chat was running on ${from} and moved to ${to}. Carry on as the same agent and do not mention the move unless asked.${summary ? `\nSummary of the chat so far:\n${summary}` : ""}\nThe latest turns follow word for word.`,
  );
  const by = actorOf(ctx);
  ctx.emit("turn.engine_switched", input.threadId, {
    threadId: input.threadId,
    agentId,
    from,
    to: input.driver,
    handoffTurns,
    by,
  });
  ctx.emit("agent.model_changed", input.threadId, {
    threadId: input.threadId,
    agentId,
    model: input.model,
    provider,
    by,
  });
  return { engine: input.driver, model: input.model, quietLine, handoffTurns };
}

// ---- incidents

type IncidentKind = "label_denied" | "scrub_miss" | "runaway_spend" | "repeated_failure" | "person_report" | "other";
type IncidentState = "open" | "assigned" | "resolved";
interface Incident {
  incidentId: string;
  kind: IncidentKind;
  title: string;
  state: IncidentState;
  ownerId?: string;
  agentId?: string;
  turnId?: string;
  openedAt: number;
  resolvedAt?: number;
  notes: Array<{ by: string; at: number; text: string }>;
}

function incidentOf(ctx: EngineCtx, r: Row): Incident {
  const id = String(r["id"]);
  const notes = rows(
    ctx,
    "SELECT by_principal, at, note_text FROM engine_incident_notes WHERE incident_id = ? ORDER BY n ASC",
    id,
  ).map((n) => ({ by: String(n["by_principal"]), at: Number(n["at"]), text: String(n["note_text"]) }));
  const owner = orUndef(r["owner_id"]),
    agent = orUndef(r["agent_id"]),
    turn = orUndef(r["turn_id"]);
  return {
    incidentId: id,
    kind: String(r["kind"]) as IncidentKind,
    title: String(r["title"]),
    state: String(r["state"]) as IncidentState,
    ...(owner === undefined ? {} : { ownerId: owner }),
    ...(agent === undefined ? {} : { agentId: agent }),
    ...(turn === undefined ? {} : { turnId: turn }),
    openedAt: Number(r["opened_at"]),
    ...(r["resolved_at"] === null || r["resolved_at"] === undefined ? {} : { resolvedAt: Number(r["resolved_at"]) }),
    notes,
  };
}

function loadIncident(ctx: EngineCtx, incidentId: string): Incident {
  ensure(ctx.db);
  const r = rows(ctx, "SELECT * FROM engine_incidents WHERE id = ?", incidentId)[0];
  if (!r) raise(ctx, "validation.not_found", "There is no such incident.", { incidentId });
  return incidentOf(ctx, r);
}

function addNote(ctx: EngineCtx, incidentId: string, text: string): void {
  const n = Number(
    rows(ctx, "SELECT COALESCE(MAX(n), 0) + 1 AS n FROM engine_incident_notes WHERE incident_id = ?", incidentId)[0]?.[
      "n"
    ] ?? 1,
  );
  ctx.db.run(
    "INSERT INTO engine_incident_notes (incident_id, n, by_principal, at, note_text) VALUES (?, ?, ?, ?, ?)",
    incidentId,
    n,
    actorOf(ctx),
    ctx.now(),
    text,
  );
}

/** Open an incident from inside the module (a scrub miss, a label denial, runaway spend). Handlers and the worker use it; the capability wraps it. */
export function openIncident(
  ctx: EngineCtx,
  input: { kind: IncidentKind; title: string; agentId?: string; turnId?: string; note?: string; ownerId?: string },
): Incident {
  ensure(ctx.db);
  const incidentId = mintId("inc", ctx.now());
  ctx.db.run(
    `INSERT INTO engine_incidents (id, kind, title, state, owner_id, agent_id, turn_id, opened_by, opened_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    incidentId,
    input.kind,
    input.title,
    input.ownerId === undefined ? "open" : "assigned",
    input.ownerId ?? null,
    input.agentId ?? null,
    input.turnId ?? null,
    actorOf(ctx),
    ctx.now(),
  );
  if (input.note !== undefined && input.note.trim() !== "") addNote(ctx, incidentId, input.note);
  ctx.emit("incident.opened", incidentId, {
    incidentId,
    kind: input.kind,
    ...(input.ownerId === undefined ? {} : { ownerId: input.ownerId }),
  });
  return loadIncident(ctx, incidentId);
}

export function incidentOpen(
  ctx: EngineCtx,
  input: { kind: IncidentKind; title: string; agentId?: string; turnId?: string; note?: string },
): { incident: Incident } {
  if (input.title.trim() === "") raise(ctx, "validation.bad_input", "Give the incident a title.");
  // an incident about a reply nobody has would be about nothing
  ensureExtra(ctx.db);
  if (input.turnId !== undefined && rows(ctx, "SELECT 1 FROM engine_turns WHERE turn_id = ?", input.turnId).length === 0)
    raise(ctx, "validation.not_found", "There is no such turn.", { turnId: input.turnId });
  return { incident: openIncident(ctx, input) };
}

export function incidentsList(
  ctx: EngineCtx,
  input: { state?: IncidentState[]; cursor?: string; limit?: number },
): { incidents: Incident[]; next?: string; total?: number } {
  ensure(ctx.db);
  const states = input.state && input.state.length > 0 ? input.state : null;
  const where = states ? `WHERE state IN (${states.map(() => "?").join(", ")})` : "";
  const args: unknown[] = states ? [...states] : [];
  const total = Number(rows(ctx, `SELECT COUNT(*) AS n FROM engine_incidents ${where}`, ...args)[0]?.["n"] ?? 0);
  const limit = input.limit ?? 50;
  const offset = input.cursor !== undefined && /^\d+$/.test(input.cursor) ? Number(input.cursor) : 0;
  const page = rows(
    ctx,
    `SELECT * FROM engine_incidents ${where} ORDER BY opened_at DESC, id DESC LIMIT ? OFFSET ?`,
    ...args,
    limit,
    offset,
  );
  const next = offset + page.length < total ? String(offset + page.length) : undefined;
  return { incidents: page.map((r) => incidentOf(ctx, r)), ...(next === undefined ? {} : { next }), total };
}

export const incidentGet = (ctx: EngineCtx, input: { incidentId: string }): { incident: Incident } => ({
  incident: loadIncident(ctx, input.incidentId),
});

export function incidentAssign(ctx: EngineCtx, input: { incidentId: string; ownerId: string }): { incident: Incident } {
  const cur = loadIncident(ctx, input.incidentId);
  if (cur.state === "resolved")
    raise(ctx, "validation.precondition_failed", "This incident is resolved. Reopen is not part of v1.", {
      incidentId: input.incidentId,
    });
  ctx.db.run(
    "UPDATE engine_incidents SET owner_id = ?, state = 'assigned' WHERE id = ?",
    input.ownerId,
    input.incidentId,
  );
  ctx.emit("incident.assigned", input.incidentId, { incidentId: input.incidentId, ownerId: input.ownerId });
  return { incident: loadIncident(ctx, input.incidentId) };
}

export function incidentResolve(ctx: EngineCtx, input: { incidentId: string; note: string }): { incident: Incident } {
  const cur = loadIncident(ctx, input.incidentId);
  if (cur.state === "resolved") return { incident: cur };
  if (input.note.trim() === "") raise(ctx, "validation.bad_input", "Say what was done before resolving.");
  addNote(ctx, input.incidentId, input.note);
  ctx.db.run(
    "UPDATE engine_incidents SET state = 'resolved', resolved_at = ? WHERE id = ?",
    ctx.now(),
    input.incidentId,
  );
  ctx.emit("incident.resolved", input.incidentId, { incidentId: input.incidentId, by: actorOf(ctx) });
  return { incident: loadIncident(ctx, input.incidentId) };
}

export function incidentNote(ctx: EngineCtx, input: { incidentId: string; text: string }): { incident: Incident } {
  loadIncident(ctx, input.incidentId);
  if (input.text.trim() === "") raise(ctx, "validation.bad_input", "A note needs some text.");
  addNote(ctx, input.incidentId, input.text);
  return { incident: loadIncident(ctx, input.incidentId) };
}

/**
 * Pause one agent's turn in a thread at its next safe point (after the call it is on), keeping everything it did; it goes on with engine.resume_paused. The same reach as Stop: a person may pause what they could stop.
 */
export async function pause(
  ctx: EngineCtx,
  input: { threadId: string; agentId?: string; reason?: string },
): Promise<{ paused: number; held: number }> {
  // for the server only: the person's own handle is runs.node.control (owner or manager of the run), which asks this after checking who is pressing
  if (!isSystemCall(ctx as Parameters<typeof isSystemCall>[0]))
    raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  const engine = await open(ctx, input.threadId);
  const own =
    ctx.principal.kind === "agent" && ctx.actingFor === undefined ? await ownsHelper(ctx, input.threadId) : false;
  const { none, ...reach } = stopReach(ctx, input.agentId, false, input.agentId === undefined, own);
  if (none) return { paused: 0, held: 0 };
  const who = { ...(reach.agentId === undefined ? {} : { agentId: reach.agentId }) };
  const paused = engine.pause(input.threadId, { ...who, reason: input.reason ?? "a limit was reached" });
  // a turn on an engine that runs its own tools is not paused between calls: its next call, and every one after, is refused at the hook until the limit is raised or the turn ends
  const cli = engine.cliRunning(input.threadId, who);
  for (const a of cli) holdOn(input.threadId, a);
  return { paused, held: cli.length };
}

/** Go on with the turns paused in a thread: each starts again as a turn of its own, told what it had done. */
export async function resumePaused(
  ctx: EngineCtx,
  input: { threadId: string; agentId?: string; qseq?: number },
): Promise<{ resumed: number; lost: number; released: number }> {
  // for the server only: the person's own handle is runs.node.control (owner or manager of the run), which asks this after checking who is pressing
  if (!isSystemCall(ctx as Parameters<typeof isSystemCall>[0]))
    raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });

  const engine = await open(ctx, input.threadId);
  const own =
    ctx.principal.kind === "agent" && ctx.actingFor === undefined ? await ownsHelper(ctx, input.threadId) : false;
  const { none, ...reach } = stopReach(ctx, input.agentId, false, input.agentId === undefined, own);
  if (none) return { resumed: 0, lost: 0, released: 0 };
  // the limit is raised: what it held at the hook goes on, and what it paused starts again
  // one named turn goes on without lifting any spend hold: that is what a question about a parked turn does, never a limit raised
  const released = input.qseq === undefined ? holdOff(input.threadId, reach.agentId) : 0;
  const only = {
    ...(reach.agentId === undefined ? {} : { agentId: reach.agentId }),
    ...(input.qseq === undefined ? {} : { qseq: input.qseq }),
  };
  return {
    ...engine.resumePaused(input.threadId, Object.keys(only).length === 0 ? undefined : only),
    released,
  };
}

/**
 * Ask one subagent of a command-line engine to stop (the node that stands for it): its next call is refused with a reason and it ends. Not a kill: a subagent that makes no more calls goes on to its end. The same reach as Stop
 * for the thread it works in. Returns whether this server knew it.
 */
export async function subagentStop(
  ctx: EngineCtx,
  input: { threadId: string; runId: string; reason?: string },
): Promise<{ requested: boolean }> {
  // for the server only: the person's own handle is runs.node.control (owner or manager of the run), which asks this after checking who is pressing
  if (!isSystemCall(ctx as Parameters<typeof isSystemCall>[0]))
    raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });

  await open(ctx, input.threadId); // the same check as every control: the chat is open to this person
  return { requested: activeSubNodes()?.requestStop(input.runId, input.reason ?? "it was asked to stop") ?? false };
}
