// One question, asked in one place: is this caller in this chat? The access rules alone cannot say it: they know a chat's Space and project, and everybody in the Space passes them, also for a private chat.
// Who a private chat is for is the chat's own rule (modules/chat/handlers/may-read.ts), so the chat is asked. A check that cannot be made refuses.
import type { MayUseCtx } from "./may-use.ts";

export interface InChatCtx extends MayUseCtx {
  call?(cap: string, input: unknown): Promise<unknown>;
}

const isRefusal = (e: unknown): boolean => {
  const code = (e as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" && (code === "validation.not_found" || code.startsWith("permission."));
};

/** May this caller read the chat ("view"), or write in it ("use")? The level is the access rules' part, being in the chat is the chat's part, and both must say yes. A failure that is not a refusal goes on up. */
export async function isInChat(ctx: InChatCtx, threadId: string, level: "view" | "use"): Promise<boolean> {
  if (ctx.authorize?.({ perm: null, level }, { type: "thread", id: threadId }).effect !== "allow" || !ctx.call) return false;
  try {
    await ctx.call("threads.get", { threadId });
    return true;
  } catch (e) {
    if (isRefusal(e)) return false;
    throw e;
  }
}
