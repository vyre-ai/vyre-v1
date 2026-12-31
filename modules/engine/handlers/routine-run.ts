// A routine's run makes its agent act (spec 2.6). The agents module starts the run (on schedule, from Run Now, or a watcher on a new message) and says so with agent.routine_run_started; this wakes
// the agent with the routine's instructions as its turn's input. The turn runs for the routine's owner, on their account, and the reply is labelled "Sent by <agent> on a routine <person> set".
// Nothing is posted in the owner's name: the instructions are the engine's input only.
//   where    a schedule or Run Now answers in the routine's chat: the channel it posts results to, else one chat of its own with the agent, kept for every run. A watcher answers in the thread
//            the new message came in, and its input carries that message.
//   loops    a watcher never fires on its agent's own words or on a routine's post (agents/handlers/routines.ts onMessageReceived), and this reply is a routine's post, so it wakes no watcher.
//   once     a run is acted on once (engine_routine_runs), however many times the event is read.
//   finish   when the turn the run woke ends, the run is finished: succeeded, failed or stopped, with the turn named on the run's step log, so the routine's Last run says how it went.
import { alarmLine } from "./alarm-line.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import type { EngineCtx } from "../projections.ts";
import { queueHeldNote } from "../held-notes.ts";
import { ensureExtra } from "./extra/schema.ts";
import { ASKED_ELSEWHERE_CODE } from "../../../lib/asked-elsewhere.ts";
import { safeReason } from "../../../lib/engine-said.ts";
import { inQuotes, startOf } from "../../../lib/in-quotes.ts";
import { cutHidden } from "../../../lib/visible-text.ts";
import { quote } from "../../../agent/src/transcript/rollover.ts";
import { alarmHome } from "./alarm-chat.ts";
import type { Word } from "../word.ts";

type Obj = Record<string, unknown>;
export interface RoutineRunEvent {
  payload: { agentId: string; routineId: string; runId: string; ownerId: string; requestedBy?: string };
  /** an agent asked for this run (Run Now) */
  byAgent?: unknown;
}
export interface RoutineHost {
  call(cap: string, input: unknown, as?: string): Promise<unknown>;
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
}

const TABLE =
  'CREATE TABLE IF NOT EXISTS "engine_routine_runs" ("run_id" TEXT PRIMARY KEY, "routine_id" TEXT NOT NULL, "thread_id" TEXT, "at" INTEGER NOT NULL)';
const TURNS =
  'CREATE TABLE IF NOT EXISTS "engine_routine_turns" ("run_id" TEXT PRIMARY KEY, "thread_id" TEXT NOT NULL, "agent_id" TEXT NOT NULL, "qseq" INTEGER NOT NULL, "owner" TEXT NOT NULL, "state" TEXT NOT NULL)';
/** The chats an agent set going by itself: a routine it saved came due there, or it ran one now. Nobody asked for what follows, so it starts no "Something happens" routine (host/src/daemon/work-behind.ts). Kept
 *  apart from the routine, which the agent may delete right after. A watcher is not in here: it answers in the chat of the message that woke it, and that chat is followed already. */
const OWN =
  'CREATE TABLE IF NOT EXISTS "engine_routine_own" ("thread_id" TEXT PRIMARY KEY, "at" INTEGER NOT NULL)';
const CHATS =
  'CREATE TABLE IF NOT EXISTS "engine_routine_chats" ("routine_id" TEXT PRIMARY KEY, "thread_id" TEXT NOT NULL)';
/** The runs whose agent could not do what it asked for, because another turn waits for the answer to the same card: such a run did not succeed, also when its turn ended well. */
const UNMET = 'CREATE TABLE IF NOT EXISTS "engine_routine_unmet" ("run_id" TEXT PRIMARY KEY)';
/** The state of a link whose turn went well and whose answer is still to be saved: this and the id of that turn. A try that comes after it has another id, so it can not pass for it. */
const WELL = "well:";
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Where the instruction a person wrote starts in the two notes below. */
const ITS_OWN = "it is the routine's own instruction:\n";
const FOR_THIS = "answer here, once. Its instruction:\n";
const TELL_THEM = 'If something is down or broken, or your person has to do something, put it on a line that starts "Needs you:" and they are notified. If all is well, say so in one short line.';

/** Did a routine's answer say its person has to know now? Only at the start of a line, so words it only quotes do not count. */
export const needsOwner = (answer: string): boolean => /^[\s>#*_-]*needs you[*_]*:/im.test(answer);

/** The instruction in a routine's or a watcher's note, without the message that woke the watcher, which a stranger may have written. "" for any other note. */
export function instructionIn(note: string): string {
  const mark = note.startsWith('Your routine "') ? ITS_OWN : note.startsWith('Your watcher "') ? FOR_THIS : "";
  // a routine's instruction is after the first mark, whatever it says itself; a watcher's note holds the message first, so there the last mark counts
  const at = mark === "" ? -1 : mark === ITS_OWN ? note.indexOf(mark) : note.lastIndexOf(mark);
  return at < 0 ? "" : note.slice(at + mark.length);
}

/** The most characters of a name or a title in the two notes below. */
const NAME = 200;

/** What the agent is told when its routine is due: what to do, and that nobody is waiting in the chat for an answer to a question. */
export function routineNote(r: { title: string; prompt: string }): string {
  return `Your routine ${inQuotes(r.title, NAME)} is due now. Do what it says and post the result here. ${TELL_THEM} Nobody asked this in the chat; ${ITS_OWN}${r.prompt}`;
}

/** What a watcher's agent is told: the new message that woke it, who wrote it, and the routine's instructions for it. It answers in that thread, once. Anybody may have written the message, so every line of it is marked as quoted. */
export function watcherNote(
  r: { title: string; prompt: string },
  m: { who: string; body: string; where: string },
): string {
  return `Your watcher ${inQuotes(r.title, NAME)} was woken by a new message in ${inQuotes(m.where, NAME)} from ${inQuotes(m.who, NAME)}:\n${quote(startOf(cutHidden(m.body), 4000))}\nDo what the watcher says for this message and ${FOR_THIS}${r.prompt}`;
}

/** The routine's chat: the channel it posts to, else one chat with the agent for this routine, made once and kept. */
async function chatOf(
  ctx: EngineCtx,
  host: RoutineHost,
  r: { routineId: string; agentId: string; title: string; channelId?: string },
  owner: string,
  why?: string,
): Promise<string> {
  if (r.channelId)
    return (
      (await host.call("channels.get", { channelId: r.channelId }, owner)) as { channel: { mainThreadId: string } }
    ).channel.mainThreadId;
  ctx.db.run(CHATS);
  const kept = str(
    (
      ctx.db.all("SELECT thread_id FROM engine_routine_chats WHERE routine_id = ?", r.routineId)[0] as Obj | undefined
    )?.["thread_id"],
  );
  if (kept) {
    try {
      await host.call("threads.get", { threadId: kept }, owner);
      return kept;
    } catch {
      /* deleted since: a new one below */
    }
  }
  const made = (await host.call(
    "chat.start",
    { kind: "chat", agentIds: [r.agentId], title: r.title, idempotencyKey: `routine-chat:${r.routineId}:${ctx.now()}` },
    owner,
  )) as { thread: { threadId: string } };
  ctx.db.run(
    "INSERT OR REPLACE INTO engine_routine_chats (routine_id, thread_id) VALUES (?, ?)",
    r.routineId,
    made.thread.threadId,
  );
  if (why !== undefined) await host.call("chat.rule_line", { threadId: made.thread.threadId, body: why });
  return made.thread.threadId;
}

/** The message a watcher's run was started for, as its agent is told it. Null when the run names none or it cannot be read as the owner. */
async function triggerOf(
  host: RoutineHost,
  runId: string,
  owner: string,
): Promise<{ threadId: string; body: string; who: string; where: string } | null> {
  const run = (
    (await host.call("runs.get", { runId }, owner)) as {
      run?: { trigger?: { messageId?: string; threadId?: string; channelId?: string } };
    }
  ).run;
  const t = run?.trigger;
  if (!t?.messageId || !t.threadId) return null;
  const m = (
    (await host.call("chat.message.get", { threadId: t.threadId, messageId: t.messageId }, owner)) as {
      message?: { body?: string; author?: { id?: string } };
    }
  ).message;
  let who = "someone";
  if (m?.author?.id) {
    try {
      const n = (
        (await host.call("access.principals.get", {
          principal: { kind: m.author.id.startsWith("agt_") ? "agent" : "person", id: m.author.id },
        })) as { principal?: { name?: unknown } }
      ).principal?.name;
      if (typeof n === "string" && n.trim()) who = n.trim();
    } catch {
      /* a plain word is enough */
    }
  }
  let where = "the channel";
  if (t.channelId) {
    try {
      const c = (
        (await host.call("channels.get", { channelId: t.channelId }, owner)) as { channel?: { name?: string } }
      ).channel;
      if (c?.name) where = `#${c.name}`;
    } catch {
      /* the channel */
    }
  }
  return { threadId: t.threadId, body: m?.body ?? "", who, where };
}

/**
 * Is this routine its owner's own word: they set it up or asked for it, and nobody changed it since (modules/agents/routine-handed.ts wordOf)? Not when it was written in a chat that had read outside words and its owner did
 * not save it by hand. One that something from outside starts is theirs too, and its steps are looked at first.
 */
export async function routineWordOf(call: (cap: string, input: Record<string, unknown>) => Promise<unknown>, routineId: string, owner: string): Promise<Word | undefined> {
  try {
    const { word, event } = (await call("host.hook.call.agents.routine_word", { input: { routineId } })) as { word?: "hand" | "asked"; event?: boolean };
    if (word === undefined || (word === "asked" && ((await call("gate.text.outside", { ids: [routineId] })) as { outside: string[] }).outside.length > 0)) return undefined;
    return { person: owner, root: routineId, ...(event ? { look: true as const } : {}) };
  } catch {
    return undefined;
  }
}

export async function onRoutineRun(
  ctx: EngineCtx,
  host: RoutineHost,
  engine: TurnEngine,
  open: (threadId: string, person: string) => Promise<unknown>,
  e: RoutineRunEvent,
): Promise<string[]> {
  const p = e.payload;
  if (!p.runId || !p.ownerId?.startsWith("usr_")) return [];
  ctx.db.run(TABLE);
  ctx.db.run(TURNS);
  ctx.db.run(OWN);
  if (ctx.db.all("SELECT 1 AS x FROM engine_routine_runs WHERE run_id = ?", p.runId).length > 0) return [];
  const list = (await host.call("agents.routines.list", { agentId: p.agentId }, p.ownerId)) as {
    routines?: Array<{ routineId: string; agentId: string; title: string; prompt: string; channelId?: string; setBy?: { kind?: string } }>;
  };
  const r = (list.routines ?? []).find((x) => x.routineId === p.routineId);
  if (!r) {
    host.log?.("a routine run names a routine its owner no longer has", { routineId: p.routineId, runId: p.runId });
    return [];
  }
  const watcher = str(p.requestedBy).startsWith("watch:");
  let threadId: string;
  let note: string;
  if (watcher) {
    const trig = await triggerOf(host, p.runId, p.ownerId);
    if (!trig) {
      host.log?.("a watcher run names no message", { routineId: p.routineId, runId: p.runId });
      return [];
    }
    threadId = trig.threadId;
    note = watcherNote(r, trig);
  } else {
    const home = r.channelId === undefined ? await alarmHome(host, r, p.ownerId) : {};
    threadId = home.threadId ?? (await chatOf(ctx, host, r, p.ownerId, home.why));
    note = (str(p.requestedBy).startsWith("alarm:") ? await alarmLine(host, p.runId, p.ownerId) : "") + routineNote(r);
  }
  // an alarm saved or changed from a chat that had read outside words is those words: its chat says so before the agent wakes, as if the message had come in. No mark, no wake: this throws and the event is read again
  const { outside } = (await host.call("gate.text.outside", { ids: [r.routineId] })) as { outside: string[] };
  if (outside.length > 0) await host.call("gate.taint.mark", { threads: [threadId], source: "text:agents.routine.save" });
  await open(threadId, p.ownerId);
  // a watcher's agent need not be in the channel it watches: it answers there for the person who set the watcher
  engine.engage(threadId, { id: r.agentId, mode: "listen" });
  const word = await routineWordOf((cap, input) => ctx.call(cap, input), r.routineId, p.ownerId);
  // one save: a server that stops in between has started nothing, and the event is read again
  return together(ctx.db, () => {
    if (ctx.db.all("SELECT 1 AS x FROM engine_routine_runs WHERE run_id = ?", p.runId).length > 0) return [];
    if (!watcher && (r.setBy?.kind === "agent" || e.byAgent !== undefined)) ctx.db.run("INSERT OR REPLACE INTO engine_routine_own (thread_id, at) VALUES (?, ?)", threadId, ctx.now());
    const qseq = engine.wake(threadId, r.agentId, { about: `run:${p.runId}`, routine: true, from: p.ownerId, word });
    queueHeldNote(threadId, r.agentId, note);
    ctx.db.run(
      "INSERT INTO engine_routine_runs (run_id, routine_id, thread_id, at) VALUES (?, ?, ?, ?)",
      p.runId,
      r.routineId,
      threadId,
      ctx.now(),
    );
    ctx.db.run(
      "INSERT OR REPLACE INTO engine_routine_turns (run_id, thread_id, agent_id, qseq, owner, state) VALUES (?, ?, ?, ?, ?, 'queued')",
      p.runId,
      threadId,
      r.agentId,
      qseq,
      p.ownerId,
    );
    return [p.runId];
  });
}

const together = <T>(db: EngineCtx["db"], fn: () => T): T => (db.batch ? db.batch(fn) : fn());

/** The routine's run that woke this turn, or undefined when a person or another agent did. */
export function routineRunOf(ctx: Pick<EngineCtx, "db">, threadId: string, qseq: number): string | undefined {
  ctx.db.run(TURNS);
  const row = ctx.db.all("SELECT run_id FROM engine_routine_turns WHERE thread_id = ? AND qseq = ?", threadId, qseq)[0] as
    | Obj
    | undefined;
  return str(row?.["run_id"]) || undefined;
}

/** The turn a run woke waited for a person and was answered: what goes on has its own queue number, and the run goes with it. */
export function carryRoutineRun(ctx: Pick<EngineCtx, "db">, threadId: string, turnId: string, qseq: number): void {
  ensureExtra(ctx.db);
  ctx.db.run(TURNS);
  ctx.db.run(
    `UPDATE engine_routine_turns SET qseq = ? WHERE thread_id = ? AND state = 'queued'
       AND qseq = (SELECT COALESCE(row_qseq, qseq) FROM engine_turns WHERE turn_id = ? ORDER BY started_at DESC LIMIT 1)`,
    qseq,
    threadId,
    turnId,
  );
}

/**
 * The turn a run woke asked a question and was answered: the answer comes in as a message and another turn takes it up, so the run goes with that turn. Called when a turn starts, and again when it
 * waits or ends, because the card's mark on the message may not be there yet at the start. A plan sent back with a note carries no mark and is not followed.
 */
export async function carryRoutineAnswer(
  ctx: Pick<EngineCtx, "db">,
  host: RoutineHost,
  threadId: string,
  qseq: number,
): Promise<void> {
  ctx.db.run(TURNS);
  const links = ctx.db.all("SELECT owner, qseq FROM engine_routine_turns WHERE thread_id = ? AND state = 'queued'", threadId) as Obj[];
  if (links.length === 0 || links.some((l) => Number(l["qseq"]) === qseq)) return;
  const row = ctx.db.all("SELECT message_id, agent_id FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?", threadId, qseq)[0] as Obj | undefined;
  const messageId = str(row?.["message_id"]);
  const agentId = str(row?.["agent_id"]);
  if (!messageId) return;
  const got = (await host.call("chat.message.get", { threadId, messageId }, str(links[0]!["owner"]))) as {
    message?: { blocks?: Array<{ type?: string; data?: { blockId?: string } }> };
  };
  // only the server writes this mark (chat post.ts SERVER_ONLY): a person's own words can not claim to answer a card
  const blockId = got.message?.blocks?.find((b) => b.type === "card_answer")?.data?.blockId;
  if (!blockId) return;
  const wait = ctx.db.all("SELECT turn_id FROM engine_waits WHERE task_id = ? AND thread_id = ? AND agent_id = ?", blockId, threadId, agentId)[0] as Obj | undefined;
  const parked = wait ? recordedQseq(ctx, str(wait["turn_id"])) : undefined;
  if (parked === undefined) return;
  ctx.db.run("UPDATE engine_routine_turns SET qseq = ? WHERE thread_id = ? AND agent_id = ? AND qseq = ? AND state = 'queued'", qseq, threadId, agentId, parked);
}

/** The status a run ends with, from how its turn ended. */
export const runStatusOf = (
  ended: "turn.completed" | "turn.failed" | "turn.cancelled",
): "succeeded" | "failed" | "stopped" =>
  ended === "turn.completed" ? "succeeded" : ended === "turn.failed" ? "failed" : "stopped";

/**
 * A turn ended: if a routine's run woke it, the run is finished the way the turn went, with the turn named in its step log. A turn no run woke, or one already finished, is left alone.
 * Called by the runtime for every turn.completed, turn.failed and turn.cancelled.
 */
export async function finishRoutineRun(
  ctx: Pick<EngineCtx, "db">,
  host: RoutineHost,
  ev: {
    type: "turn.completed" | "turn.failed" | "turn.cancelled";
    turnId: string;
    threadId: string;
    qseq?: number;
    code?: string;
    message?: string;
  },
  qseqOf: (turnId: string) => number | undefined,
): Promise<string | null> {
  ctx.db.run(TURNS);
  // a turn parked before a restart is not in the engine's memory: what was written down has its queue number
  const qseq = ev.qseq ?? qseqOf(ev.turnId) ?? recordedQseq(ctx, ev.turnId);
  if (qseq === undefined) return null;
  const row = ctx.db.all(
    `SELECT run_id, owner FROM engine_routine_turns WHERE thread_id = ? AND qseq = ? AND (state = 'queued' OR state LIKE '${WELL}%')`,
    ev.threadId,
    qseq,
  )[0] as Obj | undefined;
  if (!row) return null;
  // the answer is not saved yet: a server that stops here does the work again, so the run is over with the answer (runtime.ts, message.received)
  if (ev.type === "turn.completed" && !answerSaved(ctx, ev.threadId, qseq)) {
    ctx.db.run("UPDATE engine_routine_turns SET state = ? WHERE run_id = ?", WELL + ev.turnId, str(row["run_id"]));
    return null;
  }
  return endRun(ctx, host, str(row["run_id"]), ev);
}

/** The turn's request is on a card another turn waits on (turn.asked_elsewhere): its run, if a routine woke it, will not end as succeeded. */
export function noteUnmet(ctx: Pick<EngineCtx, "db">, threadId: string, qseq: number): void {
  const runId = routineRunOf(ctx, threadId, qseq);
  if (!runId) return;
  ctx.db.run(UNMET);
  ctx.db.run("INSERT OR IGNORE INTO engine_routine_unmet (run_id) VALUES (?)", runId);
}

function recordedQseq(ctx: Pick<EngineCtx, "db">, turnId: string): number | undefined {
  ensureExtra(ctx.db);
  const row = ctx.db.all("SELECT COALESCE(row_qseq, qseq) AS qseq FROM engine_turns WHERE turn_id = ?", turnId)[0] as Obj | undefined;
  return row ? Number(row["qseq"]) : undefined;
}

const answerSaved = (ctx: Pick<EngineCtx, "db">, threadId: string, qseq: number): boolean =>
  ctx.db.all(
    "SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND qseq = ? AND state IN ('queued', 'running', 'stopping')",
    threadId,
    qseq,
  ).length === 0;

/** Says to the run how its turn ended. The link stays open (ending) until the run took it, so a server that stops here says it at its next start (settleRoutineRuns). */
async function endRun(
  ctx: Pick<EngineCtx, "db">,
  host: RoutineHost,
  runId: string,
  end: { type: "turn.completed" | "turn.failed" | "turn.cancelled"; turnId: string; code?: string; message?: string },
): Promise<string | null> {
  ctx.db.run(UNMET);
  const unmet = ctx.db.all("SELECT 1 FROM engine_routine_unmet WHERE run_id = ?", runId).length > 0;
  const ev: typeof end =
    unmet && end.type === "turn.completed"
      ? {
          type: "turn.failed",
          turnId: end.turnId,
          code: ASKED_ELSEWHERE_CODE,
          message: "Not done yet: somebody was asked for the same thing before, and that is not settled yet.",
        }
      : end;
  const mark = (state: "ending" | "done"): void =>
    void ctx.db.run("UPDATE engine_routine_turns SET state = ? WHERE run_id = ?", state, runId);
  mark("ending");
  const status = runStatusOf(ev.type);
  try {
    await host.call("runs.record_step", {
      runId,
      step: "agent turn",
      attempt: 1,
      state: status,
      outputRef: `turn:${ev.turnId}`,
    });
  } catch (e) {
    host.log?.("a routine run's turn was not linked", { runId, error: e instanceof Error ? e.message : String(e) });
  }
  try {
    await host.call("runs.finish", {
      runId,
      status,
      ...(status === "succeeded" ? { summary: "The agent answered" } : {}),
      ...(status === "failed"
        ? {
            error: {
              code: ev.code ?? "turn_failed",
              message: ev.message ? safeReason(ev.code, ev.message).slice(0, 300) : "The agent's turn did not finish.",
              step: "agent turn",
            },
          }
        : {}),
    });
  } catch (e) {
    // over already (its owner stopped it), or deleted: nothing is left to say
    const x = e as { code?: string; details?: { reason?: string } };
    if (x.details?.reason === "run_finished" || x.code === "validation.not_found") mark("done");
    host.log?.("a routine run was not finished", { runId, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
  mark("done");
  return runId;
}

/**
 * At a start: the runs whose turn was over when the last server stopped, and which were not told so. A turn that still waits or runs is picked up by the engine and ends its run itself.
 * With a chat: the runs in it whose turn went well and whose answer is saved now. A turn that ended in another way tells its run itself (finishRoutineRun).
 */
export async function settleRoutineRuns(
  ctx: Pick<EngineCtx, "db">,
  host: RoutineHost,
  threadId?: string,
): Promise<string[]> {
  // on a new Space no turn was saved yet, so its tables may not be there
  ensureExtra(ctx.db);
  ctx.db.run(TURNS);
  const well = `r.state = '${WELL}' || q.turn_id`;
  const left = ctx.db.all(
    `SELECT r.run_id, q.state AS row_state, t.turn_id, t.state AS turn_state, t.error, ${well} AS well
       FROM engine_routine_turns r
       JOIN engine_thread_queue q ON q.thread_id = r.thread_id AND q.qseq = r.qseq AND q.state IN ('done', 'cancelled')
       LEFT JOIN engine_turns t ON t.turn_id = (SELECT turn_id FROM engine_turns WHERE thread_id = r.thread_id AND COALESCE(row_qseq, qseq) = r.qseq ORDER BY started_at DESC LIMIT 1)
      WHERE (t.state IS NOT 'waiting' OR NOT EXISTS (SELECT 1 FROM engine_waits w WHERE w.turn_id = t.turn_id))
        AND ${threadId === undefined ? `(r.state IN ('queued', 'ending') OR r.state LIKE '${WELL}%')` : `r.thread_id = ? AND (${well})`}`,
    ...(threadId === undefined ? [] : [threadId]),
  ) as Obj[];
  const out: string[] = [];
  for (const l of left) {
    const type =
      l["row_state"] === "cancelled" || l["turn_state"] === "cancelled"
        ? "turn.cancelled"
        : l["turn_state"] === "completed" || l["well"] === 1
          ? "turn.completed"
          : "turn.failed";
    const runId = str(l["run_id"]);
    let error: { code?: string; message?: string } = {};
    if (typeof l["error"] === "string") error = JSON.parse(l["error"]) as typeof error;
    const done = await endRun(ctx, host, runId, {
      type,
      turnId: str(l["turn_id"]) || `none:${runId}`,
      ...(error.code ? { code: error.code } : {}),
      ...(error.message ? { message: error.message } : {}),
    });
    if (done) out.push(done);
  }
  return out;
}

/**
 * A routine's Run was stopped by its owner or a Manage holder (run.stopped): the turn it woke stops too, on this host, through the same durable Stop as a person's (the queue row says
 * stopping or cancelled before this answers, so a restart does not bring it back). Once per run; a run whose turn already ended is left alone.
 */
export async function onRoutineRunStopped(
  ctx: Pick<EngineCtx, "db">,
  engine: TurnEngine,
  open: (threadId: string, person: string) => Promise<unknown>,
  runId: string,
): Promise<string[]> {
  ctx.db.run(TURNS);
  const row = ctx.db.all(
    `SELECT thread_id, qseq, owner FROM engine_routine_turns WHERE run_id = ? AND (state IN ('queued', 'stopping') OR state LIKE '${WELL}%')`,
    runId,
  )[0] as Obj | undefined;
  if (!row) return [];
  // stopping first, done last: a server that stops in between stops the turn when it reads the event again
  ctx.db.run("UPDATE engine_routine_turns SET state = 'stopping' WHERE run_id = ?", runId);
  const threadId = str(row["thread_id"]);
  await open(threadId, str(row["owner"]));
  const qseq = Number(row["qseq"]);
  // no queued or running turn there: it is parked on a card, which goes back with it
  if ((await engine.stopTurn(threadId, qseq, "stop")) === null) {
    ensureExtra(ctx.db);
    const turn = ctx.db.all("SELECT turn_id FROM engine_turns WHERE thread_id = ? AND COALESCE(row_qseq, qseq) = ? ORDER BY started_at DESC LIMIT 1", threadId, qseq)[0] as Obj | undefined;
    if (turn) engine.stopParked(threadId, str(turn["turn_id"]), "stop");
  }
  ctx.db.run("UPDATE engine_routine_turns SET state = 'done' WHERE run_id = ?", runId);
  return [runId];
}
