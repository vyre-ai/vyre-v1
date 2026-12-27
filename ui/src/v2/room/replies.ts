// A message with answers in its own thread says so under it, on computer and on phone: how many, and who wrote them, or that it waits for the person who looks.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message } from "./queries.ts";

export interface Replies { thread: string; count: number; by: string[]; /** something asked in that thread is this person's to answer */ waits?: true }

/** "1 reply from Clara". The server names at most three who wrote, so three of them may be more. */
export function repliesLine({ count, waits }: Pick<Replies, "count" | "waits">, names: string[]): string {
  if (waits) return "Waits for you";
  const who = names.length >= 3 ? `${names[0]}, ${names[1]} and others` : names.join(" and ");
  return `${count} ${count === 1 ? "reply" : "replies"}${who ? " from " + who : ""}`;
}

/** The chats in which something waits for this person, from their own list (what Home shows). Not readable is none: the line then keeps its count. */
async function waitingIn(call: LiveCall): Promise<Set<string>> {
  const got = (await call("tasks.needs_you", { limit: 200 }).catch(() => null)) as CapMap["tasks.needs_you"]["out"] | null;
  // a held act names the chat it was asked in; a question or a plan comes from its chat
  return new Set((got?.items ?? []).flatMap(({ task: t, yourTurn, handledBy }) => (yourTurn && !handledBy ? [t.askThreadId ?? (t.source?.kind === "chat" ? t.source.id : "")] : [])));
}

/** The chat's messages with their answer counts, read from the threads under it. Someone who may not list them sees the chat without the line. */
export async function withReplies(call: LiveCall, threadId: string, messages: Message[]): Promise<Message[]> {
  const got = await call("threads.list", { parentThreadId: threadId, kind: ["thread"], order: "latest", limit: 200 }).catch(() => null);
  if (!got) return messages;
  const under = new Map<string, Replies>();
  for (const t of (got as CapMap["threads.list"]["out"]).threads) {
    if (t.parentMessageId && t.replyCount) under.set(t.parentMessageId, { thread: t.threadId, count: t.replyCount, by: (t.repliers ?? []).map((p) => p.id) });
  }
  if (!under.size) return messages;
  const waiting = await waitingIn(call);
  for (const r of under.values()) if (waiting.has(r.thread)) r.waits = true;
  return messages.map((m) => {
    const replies = m.k === "m" ? under.get(m.id) : undefined;
    return m.k === "m" && replies ? { ...m, replies } : m;
  });
}
