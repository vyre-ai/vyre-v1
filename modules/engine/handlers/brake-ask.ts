// What a person reads when the brake stops an agent (agent/src/turn-engine/brake.ts): one question in Needs you, asked once, that names the agent, what it was woken for and how often.
// Carry on wakes the agent again (handlers/checkpoint.ts resumeOnAnswer: the same record and the same rule as the "keep going?" question, told apart by CARRY_ON as its node).
import { mintId } from "../../../lib/ids.ts";
import { stoppedAfter } from "../../../agent/src/turn-engine/brake.ts";
import type { Db } from "../projections.ts";
import type { Ask } from "./checkpoint.ts";

/** In place of a Run node id: the answer carries on a stopped wake. */
export const CARRY_ON = "brake";

const WHAT: Readonly<Record<string, string>> = { goal: "the same goal", task: "the same task", wait: "the same wait", answer: "the same answer", review: "the same review", helpers: "its helpers finishing" };

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;

export async function raiseBrakeAsk(
  call: Call,
  stop: { threadId: string; agentId: string; qseq: number; about: string; from: string; times: number },
  agentName: string,
  remember: (a: Ask) => void,
): Promise<void> {
  if (!stop.from.startsWith("usr_")) return;
  const what = WHAT[stop.about.split(":")[0]!] ?? "the same thing";
  const made = (await call("tasks.create", {
    kind: "answer",
    title: `Vyre stopped ${agentName}: ${stop.times} times for ${what}`,
    summary: `${agentName} was woken ${stop.times} times for ${what} and nobody wrote in between. It is not woken for this again until you write in the chat, press Carry on, or an hour goes by without it being asked.`,
    why: "Work that comes round this often is usually going nowhere and costs money each time. Carry on to let it try again, or write in the chat.",
    assigned: { kind: "person", id: stop.from },
    source: { kind: "chat", id: stop.threadId },
    priority: "normal",
    actions: [{ key: "answer", label: "Carry on" }],
    idempotencyKey: `brake:${stop.threadId}:${stop.qseq}:${mintId("b")}`,
  })) as { task?: { id?: unknown } } | undefined;
  const taskId = made?.task?.id;
  if (typeof taskId === "string") remember({ taskId, threadId: stop.threadId, agentId: stop.agentId, nodeId: CARRY_ON, qseq: stop.qseq, asker: stop.from });
}

type Row = Record<string, unknown>;
export type Stop = Parameters<typeof raiseBrakeAsk>[1];

/** The cards of one agent in one chat, each with what it was stopped for. The table is made by the first ask (checkpoint.ts rememberAsk). */
function cardsOf(db: Db, threadId: string, agentId: string): Array<{ taskId: string; qseq: number; about: string }> {
  try {
    return (
      db.all(
        "SELECT a.task_id, a.qseq, q.about FROM engine_checkpoint_asks a JOIN engine_thread_queue q ON q.thread_id = a.thread_id AND q.qseq = a.qseq WHERE a.thread_id = ? AND a.agent_id = ? AND a.node_id = ?",
        threadId,
        agentId,
        CARRY_ON,
      ) as Row[]
    ).map((r) => ({ taskId: String(r["task_id"]), qseq: Number(r["qseq"]), about: String(r["about"]) }));
  } catch {
    return []; // no ask was ever made here
  }
}

/** Stops that still hold and have no card: the server died between the stop and the card. A later message, a run of the same work or Carry on ends a stop. */
export function unaskedStops(db: Db): Stop[] {
  const rows = db.all("SELECT thread_id, qseq, kind, agent_id, from_principal, about, stop_reason FROM engine_thread_queue ORDER BY thread_id, qseq") as Row[];
  const open = new Map<string, Stop>();
  for (const r of rows) {
    const chat = `${String(r["thread_id"])}|${String(r["agent_id"])}|`;
    if (r["kind"] !== "wake") {
      for (const key of [...open.keys()]) if (key.startsWith(chat)) open.delete(key);
      continue;
    }
    const about = String(r["about"]);
    const key = chat + about;
    if (r["stop_reason"] === "brake") {
      if (!open.has(key))
        open.set(key, { threadId: String(r["thread_id"]), agentId: String(r["agent_id"]), qseq: Number(r["qseq"]), about, from: String(r["from_principal"]), times: stoppedAfter(about) });
    } else if (r["stop_reason"] !== "waited") open.delete(key);
  }
  return [...open.values()].filter((s) => !cardsOf(db, s.threadId, s.agentId).some((c) => c.about === s.about && c.qseq >= s.qseq));
}

/** A turn starts: a card about a stop that is over (the same work runs again, or a person wrote) is taken back. */
export async function dropStopCards(call: Call, db: Db, threadId: string, agentId: string, qseq: number): Promise<void> {
  const cards = cardsOf(db, threadId, agentId);
  if (cards.length === 0) return;
  const row = (db.all("SELECT kind, about FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?", threadId, qseq) as Row[])[0];
  if (!row) return;
  for (const c of cards) {
    if (qseq <= c.qseq || (row["kind"] === "wake" && row["about"] !== c.about)) continue;
    // An answered or dismissed card is skipped by tasks.withdraw. A failure reaches the caller, and the record stays for the next turn.
    await call("tasks.withdraw", { taskId: c.taskId, note: "It is at work again." });
    db.run("DELETE FROM engine_checkpoint_asks WHERE task_id = ?", c.taskId);
  }
}
