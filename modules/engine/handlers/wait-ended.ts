// An agent that asked to be woken later (runs.wait_for) starts again when its wait ends: in the chat it was in, for the person it worked for, with what happened and the note it left itself as the engine's input.
// A paused agent is started when it is turned on again, once for all its waits that ended in that chat. Nobody starts in an archived channel.
// Nothing is posted in anybody's name. Whoever may not open that chat any more has no turn started for them, and Vyre says so in the chat.
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import { queueHeldNote } from "../held-notes.ts";
import type { EngineCtx } from "../projections.ts";
import { dropWord, keptWord, oneWord } from "../word.ts";
import type { Word } from "../word.ts";

interface Wake {
  threadId: string;
  agentId: string;
  personId: string;
  /** the message in that chat that ended the wait */
  messageId?: string;
}
export interface WaitEnded {
  name: string;
  payload: {
    runId: string;
    summary?: string;
    message?: string;
    reason?: string;
    wake?: Wake;
  };
}

export interface WaitChat {
  /** the agents that may start in the chat, asked now and as that person: none in an archived channel, refused when it is closed to them */
  agents: (threadId: string, personId: string) => Promise<readonly string[]>;
  paused: (agentId: string, personId: string) => Promise<boolean>;
  /** may this person give the agent new work */
  usable: (agentId: string, personId: string) => Promise<boolean>;
  open: (threadId: string, personId: string) => Promise<unknown>;
  /** The wait is over and nobody goes on: says so in the chat when that is because its person cannot open it any more. True when it was said. */
  tellShutOut?: (threadId: string, personId: string) => Promise<boolean>;
}

const codeOf = (e: unknown): string => String((e as { error?: { code?: string } } | null)?.error?.code ?? "");

/** What the server says of a chat and an agent, asked as the person the agent works for. */
export function waitChat(
  host: { call: (cap: string, input: Record<string, unknown>, as: string) => Promise<unknown> },
  open: WaitChat["open"],
): WaitChat {
  interface Thread {
    channelId?: string;
    parentThreadId?: string;
    agents: Array<{ agentId: string }>;
  }
  const read = async (threadId: string, as: string): Promise<Thread> =>
    ((await host.call("threads.get", { threadId }, as)) as { thread: Thread }).thread;
  return {
    open,
    usable: async (agentId, personId) =>
      ((await host.call("agents.outside.usable", { agentId }, personId)) as { usable?: boolean }).usable === true,
    agents: async (threadId, personId) => {
      const t = await read(threadId, personId);
      // a thread under a message of a channel is archived with its channel
      const channelId =
        t.channelId ?? (t.parentThreadId ? (await read(t.parentThreadId, personId)).channelId : undefined);
      if (channelId) {
        const c = (await host.call("channels.get", { channelId }, personId)) as { channel: { archived: boolean } };
        if (c.channel.archived) return [];
      }
      return t.agents.map((a) => a.agentId);
    },
    paused: async (agentId, personId) => {
      try {
        return ((await host.call("agents.status", { agentId }, personId)) as { status?: string }).status === "paused";
      } catch (e) {
        // somebody else's agent, whose page this person may not open: the engine asks again before the turn
        if (codeOf(e) === "permission.denied") return false;
        throw e;
      }
    },
  };
}

/** May the agent start there for this person? A no is an answer: the person left, was suspended, or the chat is gone. Anything else is thrown and tried again. */
export async function may(chat: WaitChat, w: Wake): Promise<"start" | "paused" | "no"> {
  try {
    if (!(await chat.agents(w.threadId, w.personId)).includes(w.agentId)) return "no";
    if (await chat.paused(w.agentId, w.personId)) return "paused";
    await chat.open(w.threadId, w.personId);
    return "start";
  } catch (e) {
    if (!/^(permission|auth)\.|^validation\.not_found$/.test(codeOf(e))) throw e;
    return "no";
  }
}

/** All of it is kept or none: a server that dies halfway does it again. */
export function together(ctx: EngineCtx, write: () => void): void {
  if (ctx.db.batch) ctx.db.batch(write);
  else write();
}

/** Start the agent with these notes, unless a turn of it for this person is about to begin: that one is given them. */
export function start(ctx: EngineCtx, engine: TurnEngine, w: Wake, about: string, notes: readonly string[], word?: Word): void {
  const next = ctx.db.all(
    "SELECT 1 AS x FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND from_principal = ? AND state = 'queued' AND routine = 0 AND steer = 0",
    w.threadId,
    w.agentId,
    w.personId,
  );
  if (next.length === 0 && answered(ctx, w)) return;
  for (const note of notes) queueHeldNote(w.threadId, w.agentId, note, w.personId);
  if (next.length === 0) engine.wake(w.threadId, w.agentId, { about, from: w.personId, word });
}

/** The name a note for a Forum post waits under: it is new work, so whether the person may give it is asked again when the agent is turned on (startHeldWaits). */
export const heldPost = (postId: string, agentId: string): string => `post:${postId}:${agentId}`;
const isPost = (heldId: string): boolean => heldId.startsWith("post:");

/** The agent is paused: the note waits until it is turned on again. */
export function hold(ctx: EngineCtx, w: Wake, id: string, note: string): void {
  ctx.db.run(
    "INSERT INTO engine_wait_held (run_id, thread_id, agent_id, person, note, at) VALUES (?, ?, ?, ?, ?, ?)",
    id,
    w.threadId,
    w.agentId,
    w.personId,
    note,
    ctx.now(),
  );
}

/** The message that ended the wait was this person's own and the agent was started by it: it has read it, and does not do the work twice. */
const answered = (ctx: EngineCtx, w: Wake): boolean =>
  w.messageId !== undefined &&
  ctx.db.all(
    "SELECT 1 AS x FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND from_principal = ? AND message_id = ? AND state <> 'cancelled'",
    w.threadId,
    w.agentId,
    w.personId,
    w.messageId,
  ).length > 0;

export async function onWaitEnded(
  ctx: EngineCtx,
  engine: TurnEngine,
  chat: WaitChat,
  event: WaitEnded,
): Promise<string[]> {
  const { runId, wake, summary, message, reason } = event.payload;
  if (!wake) return [];
  const told = (): boolean => ctx.db.all("SELECT 1 AS x FROM engine_wait_wakes WHERE run_id = ?", runId).length > 0;
  if (told()) return [];
  const answer = await may(chat, wake);
  if (told()) return [];
  if (answer === "no") {
    if (await chat.tellShutOut?.(wake.threadId, wake.personId))
      ctx.db.run("INSERT OR IGNORE INTO engine_wait_wakes (run_id, thread_id, at) VALUES (?, ?, ?)", runId, wake.threadId, ctx.now());
    return [];
  }
  const how = event.name === "run.succeeded" ? "Your wait is over" : "Your wait ended early";
  const words = summary ?? message ?? reason;
  const note = `${how}${words ? `: ${words}` : "."}`;
  together(ctx, () => {
    ctx.db.run(
      "INSERT INTO engine_wait_wakes (run_id, thread_id, at) VALUES (?, ?, ?)",
      runId,
      wake.threadId,
      ctx.now(),
    );
    if (answer === "start") {
      start(ctx, engine, wake, `wait:${runId}`, [note], keptWord(ctx.db, runId));
      dropWord(ctx.db, runId);
    }
    else hold(ctx, wake, runId, note);
  });
  return answer === "start" ? [runId] : [];
}

/** The agent was turned on again: it starts once in each chat where a wait of it ended meanwhile, if the person may still open that chat. Returns those chats. */
export async function startHeldWaits(
  ctx: EngineCtx,
  engine: TurnEngine,
  chat: WaitChat,
  agentId: string,
): Promise<string[]> {
  const started: string[] = [];
  const chats = ctx.db.all(
    "SELECT DISTINCT thread_id AS threadId, person AS personId FROM engine_wait_held WHERE agent_id = ?",
    agentId,
  ) as Array<{ threadId: string; personId: string }>;
  for (const c of chats) {
    const w: Wake = { threadId: c.threadId, agentId, personId: c.personId };
    const answer = await may(chat, w);
    if (answer === "paused") continue;
    const waited = (ctx.db.all("SELECT run_id FROM engine_wait_held WHERE agent_id = ? AND thread_id = ? AND person = ?", agentId, c.threadId, c.personId) as Array<{ run_id: string }>).some((r) => !isPost(r.run_id));
    if (answer === "no" && waited) await chat.tellShutOut?.(c.threadId, c.personId);
    const usable = answer === "start" && (await chat.usable(agentId, c.personId));
    together(ctx, () => {
      const at = [agentId, w.threadId, w.personId] as const;
      const held = ctx.db.all(
        "SELECT run_id, note FROM engine_wait_held WHERE agent_id = ? AND thread_id = ? AND person = ? ORDER BY at, rowid",
        ...at,
      ) as Array<{ run_id: string; note: string }>;
      ctx.db.run("DELETE FROM engine_wait_held WHERE agent_id = ? AND thread_id = ? AND person = ?", ...at);
      const rows = usable ? held : held.filter((r) => !isPost(r.run_id));
      if (answer === "no" || rows.length === 0) return;
      start(
        ctx,
        engine,
        w,
        `wait:${rows.at(-1)!.run_id}`,
        rows.map((r) => r.note),
        oneWord(rows.map((r) => keptWord(ctx.db, r.run_id))),
      );
      for (const r of held) dropWord(ctx.db, r.run_id);
      started.push(w.threadId);
    });
  }
  return started;
}

/** The agent was deleted: what it waited for goes with it. */
export function dropHeldWaits(ctx: EngineCtx, agentId: string): void {
  ctx.db.run("DELETE FROM engine_wait_held WHERE agent_id = ?", agentId);
}
