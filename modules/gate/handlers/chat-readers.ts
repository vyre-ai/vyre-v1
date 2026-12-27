// Whoever may open the chat a task came from may open the task, so the card names them too, and a yes is not carried out once there are more of them (guard, 27 Dec).
import type { GateCtx } from "../projections.ts";
import { openersOf } from "./openers.ts";

export interface ChatReaders {
  /** Readers that are not a list of names. */
  words: string[];
  who: { kind: string; id: string }[];
}

interface Thread {
  kind?: string;
  channelId?: string;
  parentThreadId?: string;
  projectId?: string;
  reach?: string;
}

const UNREAD: ChatReaders = { words: ["others who can open the chat it came from"], who: [] };

/** Read as the person who is asked: the server parks a call as the Space, which may not open a private chat. */
export async function chatReaders(ctx: GateCtx, asker: string | undefined, threadId: string): Promise<ChatReaders> {
  if (asker === undefined) return UNREAD;
  const read = async (cap: string, input: unknown): Promise<unknown> => (ctx.readAs ? ctx.readAs({ principal: { kind: "person", id: asker } }, cap, input) : ctx.call?.(cap, input));
  const threadOf = async (id: string): Promise<Thread> => {
    const t = ((await read("threads.get", { threadId: id })) as { thread?: Thread } | null | undefined)?.thread;
    if (!t) throw new Error("no chat");
    return t;
  };
  try {
    const own = await threadOf(threadId);
    // a reply in a channel is read by the channel
    const parent = own.kind === "thread" && own.parentThreadId !== undefined ? await threadOf(own.parentThreadId) : undefined;
    const main = parent?.channelId !== undefined ? parent : own;
    const words: string[] = [];
    if (main.channelId !== undefined) {
      const ch = ((await read("channels.get", { channelId: main.channelId })) as { channel?: { visibility?: string } } | null | undefined)?.channel;
      if (ch?.visibility !== "invite") words.push("everyone in the Space");
    }
    if (own.kind === "chat" && own.projectId !== undefined && own.reach !== "people") words.push("everyone who can open the project the chat is in");
    // the whole Space can read it: a list of names would add nothing
    if (words.includes("everyone in the Space")) return { words, who: [] };
    const open = await openersOf(ctx, asker, [{ chat: threadId }]);
    if (!open) return UNREAD;
    return { words, who: open.filter((id) => id !== asker).map((id) => ({ kind: "person", id })) };
  } catch {
    return UNREAD;
  }
}
