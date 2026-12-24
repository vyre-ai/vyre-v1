// A run about a chat is as closed as the chat. The general rights let every member look at a private channel, and only the chat knows who is in it, so a run asks the chat (chat.visible_to_me, through the host).
// The answer is fetched before a handler judges a run (withChats, askChats) and read while it judges (chatShut). A chat that was not asked about counts as closed, so a place that forgets to ask shows too little, never too much.
import { isTrustedService } from "../../lib/trust.ts";

type Principal = { kind: string; id: string };
/** The host half (host/src/seams/people.ts). */
export interface RunChats {
  /** the chat this run is filed under for access, or null */
  of(runId: string): string | null;
  opens(who: Principal, threadId: string): Promise<boolean>;
}
export interface ChatDoorCtx {
  principal: Principal;
  actingFor?: string;
  runChats?: RunChats;
  /** the chats asked about in this call, and what each said */
  chatsAsked?: Map<string, boolean>;
}

/** Is there a chat to ask, for this caller? The server itself sees every run. */
export const asksChats = (ctx: ChatDoorCtx): boolean => ctx.runChats !== undefined && !isTrustedService(ctx.principal);

/** Ask the chats of these runs, and these chats, whether the caller may open them. An agent working for a person is judged by that person. */
export async function askChats(ctx: ChatDoorCtx, runIds: readonly string[], threadIds: readonly string[] = []): Promise<void> {
  const door = ctx.runChats;
  if (!door || !asksChats(ctx)) return;
  const asked = (ctx.chatsAsked ??= new Map());
  const chats = new Set([...threadIds, ...runIds.map((id) => door.of(id)).filter((t) => t !== null)]);
  const who = ctx.actingFor === undefined ? ctx.principal : { kind: "person", id: ctx.actingFor };
  for (const t of chats) if (!asked.has(t)) asked.set(t, await door.opens(who, t));
}

/** Does this chat keep the caller out? With no host half (module tests) no chat does. */
export function threadShut(ctx: ChatDoorCtx, threadId: string): boolean {
  return asksChats(ctx) && ctx.chatsAsked?.get(threadId) !== true;
}
/** Is this run filed under a chat that keeps the caller out? */
export function chatShut(ctx: ChatDoorCtx, runId: string): boolean {
  const chat = ctx.runChats?.of(runId) ?? null;
  return chat !== null && threadShut(ctx, chat);
}
