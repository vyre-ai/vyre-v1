// The work that runs in the replies under a chat's messages. In a channel an agent answers there, so without it the channel shows nobody at work.
import { isRefusal } from "../../../lib/in-chat.ts";
import type { EngineCtx } from "../projections.ts";
import type { Bridge, LiveTurnRow } from "./bridge.ts";

/** The thread as this reader may see it, or nothing when it is closed to them. */
async function threadOf(ctx: EngineCtx, threadId: string): Promise<{ kind?: string; parentThreadId?: string } | undefined> {
  try {
    return ((await ctx.call("threads.get", { threadId })) as { thread?: { kind?: string; parentThreadId?: string } }).thread;
  } catch (e) {
    if (isRefusal(e)) return undefined;
    throw e;
  }
}

/** Each running turn in the replies under this chat, with the thread it runs in. The reader's own access to each of those threads decides, not the access to the chat above it. */
export async function repliesUnder(ctx: EngineCtx, bridge: Pick<Bridge, "writingIn" | "liveTurns">, parent: string, who: string | undefined): Promise<LiveTurnRow[]> {
  const under = await Promise.all(
    bridge.writingIn().map(async (threadId) => {
      if (threadId === parent) return [];
      const thread = await threadOf(ctx, threadId);
      // a helper's chat hangs under its chat too, and is shown with the helpers
      if (thread?.kind !== "thread" || thread.parentThreadId !== parent) return [];
      return bridge.liveTurns(threadId, who).map((t) => ({ ...t, threadId }));
    }),
  );
  return under.flat();
}
