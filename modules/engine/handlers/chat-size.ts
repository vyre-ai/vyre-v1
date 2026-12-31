// engine.chats.size: what the AI programs' copies of resting chats take now, and how much making them small has freed (chat-slim-files.ts).
import { slimTotals } from "../cli-sessions.ts";
import type { EngineCtx } from "../projections.ts";

export async function chatsSize(ctx: EngineCtx): Promise<{ bytes: number; freed: number }> {
  return slimTotals(ctx.db);
}
