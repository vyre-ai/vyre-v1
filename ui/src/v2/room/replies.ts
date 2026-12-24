// A message with answers in its own thread says so under it, on computer and on phone: how many, and who wrote them.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message } from "./queries.ts";

export interface Replies { thread: string; count: number; by: string[] }

/** "1 reply from Clara". The server names at most three who wrote, so three of them may be more. */
export function repliesLine(count: number, names: string[]): string {
  const who = names.length >= 3 ? `${names[0]}, ${names[1]} and others` : names.join(" and ");
  return `${count} ${count === 1 ? "reply" : "replies"}${who ? " from " + who : ""}`;
}

/** The chat's messages with their answer counts, read from the threads under it. Someone who may not list them sees the chat without the line. */
export async function withReplies(call: LiveCall, threadId: string, messages: Message[]): Promise<Message[]> {
  const got = await call("threads.list", { parentThreadId: threadId, kind: ["thread"], order: "latest", limit: 200 }).catch(() => null);
  if (!got) return messages;
  const under = new Map<string, Replies>();
  for (const t of (got as CapMap["threads.list"]["out"]).threads) {
    if (t.parentMessageId && t.replyCount) under.set(t.parentMessageId, { thread: t.threadId, count: t.replyCount, by: (t.repliers ?? []).map((p) => p.id) });
  }
  return messages.map((m) => {
    const replies = m.k === "m" ? under.get(m.id) : undefined;
    return m.k === "m" && replies ? { ...m, replies } : m;
  });
}
