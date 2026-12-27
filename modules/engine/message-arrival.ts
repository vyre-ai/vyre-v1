// A person can press Now or Edit on a message the chat has and the engine has not heard of yet: chat stores it first, the bridge hands it over a moment later.
// The press waits here for that moment. The bridge says when it is through with a message, so nothing polls.
import { sqlMessages } from "./projections.ts";
import type { EngineCtx } from "./projections.ts";

/** Longest a press waits for the bridge. After it the press goes on with what the engine knows. */
export const ARRIVAL_MS = 5_000;

const waiting = new Map<string, Set<() => void>>();

/** The bridge is through with this message: the engine has it now, or never will. */
export function messageHandled(messageId: string): void {
  for (const wake of [...(waiting.get(messageId) ?? [])]) wake();
}

/** Resolves at once when the engine has the message or the caller can not read it in this chat; else when the bridge is through with it. */
export async function messageArrival(
  ctx: EngineCtx,
  threadId: string,
  messageId: string,
  limitMs: number = ARRIVAL_MS,
): Promise<void> {
  if (sqlMessages(ctx.db).get(messageId)) return;
  let wake = (): void => {};
  // listen before asking the chat, so a message handed over meanwhile is not missed
  const handled = new Promise<void>((resolve) => {
    wake = resolve;
  });
  const set = waiting.get(messageId) ?? new Set<() => void>();
  waiting.set(messageId, set.add(wake));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!(await inChat(ctx, threadId, messageId))) return;
    timer = setTimeout(wake, limitMs); // standard-ok: only the longest a press may wait; the bridge ends the wait
    await handled;
  } finally {
    clearTimeout(timer);
    set.delete(wake);
    if (set.size === 0) waiting.delete(messageId);
  }
}

async function inChat(ctx: EngineCtx, threadId: string, messageId: string): Promise<boolean> {
  try {
    const got = (await ctx.call("chat.message.get", { threadId, messageId })) as { message?: unknown };
    return got.message !== undefined && got.message !== null;
  } catch {
    return false; // not there, or not theirs to read: the caller answers as for any unknown message
  }
}
