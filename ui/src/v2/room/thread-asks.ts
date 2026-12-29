// What a thread of yours asks you shows in the chat above too, as the thread's own card, read from the thread as the person. It is answered in the thread, so either place answers the one question.
// Nothing of it is written into the chat above: the message there only says which thread waits, and on what.
import { planMessage } from "./plan.ts";
import { questionMessage } from "./question.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message } from "./queries.ts";
import type { CapMap } from "../../../../generated/types.ts";

type Row = CapMap["chat.messages.list"]["out"]["messages"][number];

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** The most threads read for one page of a chat: the newest ones. */
const MOST = 8;

interface Waits {
  thread: string;
  /** the block that waits; empty when the message only says the thread has a question, so any that waits there */
  block: string;
  at: number;
}

/** Vyre's line about a job that ended its turn with a card waiting (modules/chat/handlers/home-result.ts). A plan does not hold its turn, so this line is all the chat above is told. */
function asking(r: Row): Waits[] {
  if (r.kind !== "system") return [];
  return (r.blocks ?? []).flatMap((b) => {
    const d = obj(b.data);
    const thread = str(obj(d["target"])["id"]);
    return b.type === "link_card" && d["lead"] === "Has a question" && obj(d["target"])["type"] === "thread" && thread ? [{ thread, block: "", at: r.createdAt }] : [];
  });
}

/** The messages that say a thread waits on a block of its own. */
function waits(rows: Row[]): Waits[] {
  return rows.flatMap((r) => {
    const blocks = r.blocks ?? [];
    const thread = blocks.map((b) => (b.type === "from_thread" ? str(obj(b.data)["threadId"]) : "")).find((id) => id !== "");
    if (!thread) return asking(r);
    return blocks.flatMap((b) => {
      const d = obj(b.data);
      const block = str(d["taskId"]);
      return b.type === "turn_status" && d["state"] === "waiting" && block.startsWith("blk_") ? [{ thread, block, at: r.createdAt }] : [];
    });
  });
}

/** `messages` with a card for each question or plan a thread waits on, where the chat said so. A thread that cannot be read adds nothing. */
export async function withThreadAsks(call: LiveCall, rows: Row[], messages: Message[]): Promise<Message[]> {
  const open = waits(rows);
  if (!open.length) return messages;
  const threads = [...new Set(open.map((w) => w.thread).reverse())].slice(0, MOST);
  const read = new Map(
    await Promise.all(
      threads.map(async (threadId) => {
        const out = (await call("chat.messages.list", { threadId, limit: 80 }).catch(() => null)) as CapMap["chat.messages.list"]["out"] | null;
        return [threadId, out?.messages ?? []] as const;
      }),
    ),
  );
  const all = [...messages];
  const done = new Set<string>();
  for (const w of open) {
    for (const row of read.get(w.thread) ?? []) {
      for (const block of row.blocks ?? []) {
        const card = block.type === "plan" ? planMessage : block.type === "question" ? questionMessage : null;
        // named by its block, it shows answered or not; found by the line alone, only while it waits
        const meant = w.block ? block.id === w.block : (block.state ?? "waiting") === "waiting";
        if (!card || !meant || done.has(block.id)) continue;
        done.add(block.id);
        const after = all.findIndex((m) => (m.ts ?? 0) > w.at);
        all.splice(after < 0 ? all.length : after, 0, { ...card(block, { id: row.messageId, day: "", at: "", ts: w.at }, row.author.id), in: w.thread });
      }
    }
  }
  return all;
}
