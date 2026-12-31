// What memory has to say about a message is for the people in that chat. It also writes down what the chat was already told, so a caller who only knows a chat id must not reach it: the chat would not be reminded any more.
import { isInChat } from "../../../lib/in-chat.ts";
import { isEngineCall } from "../../../lib/trust.ts";
import { raise } from "../projections.ts";
import type { MemCtx } from "../projections.ts";
import { pointer } from "./facts.ts";

/** memory.pointer as it is called: the engine asked for its person when the turn began, anybody else is asked here. Outside the chat, it is a chat that does not exist. */
export async function pointerInChat(ctx: MemCtx, input: Parameters<typeof pointer>[1]): ReturnType<typeof pointer> {
  if (!isEngineCall(ctx) && !(await isInChat(ctx, input.threadId, "view"))) raise(ctx, "validation.not_found", "There is no such chat.");
  return await pointer(ctx, input);
}
