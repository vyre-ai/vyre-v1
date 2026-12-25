// Which reason of a key request somebody reads. One request can be asked for in several chats, each time with its own reason, and a reason given in one chat may be closed to the people of another.
import type { RequestRow, VaultReqCtx } from "../projections.ts";

export const ELSEWHERE = "Asked in another chat.";

/** The reasons given so far, by chat ("" for no chat) and by the admin who was asked with a later one. */
export const reasonsOf = (row: RequestRow): Record<string, string> =>
  row.reasons_json ? (JSON.parse(row.reasons_json) as Record<string, string>) : { [row.thread_id ?? ""]: row.reason };

/** What this chat may show: only a reason given in it. */
export const reasonIn = (row: RequestRow, thread: string | undefined): string => reasonsOf(row)[thread ?? ""] ?? ELSEWHERE;

/** What this person was asked with. Every admin may decide a connect card, also one nobody asked: that one was given no reason, so only the person it is for reads the first one. */
export function reasonTo(row: RequestRow, person: string): string {
  const given = reasonsOf(row)[person];
  if (given !== undefined) return given;
  return row.service && person !== (row.asker_id ?? row.requester_id) ? ELSEWHERE : row.reason;
}

/** What the caller reads. An agent repeats what it reads in the chat it is in, so of an agent's ask it gets that chat's reason only. */
export function reasonFor(ctx: VaultReqCtx, row: RequestRow): string {
  if (ctx.principal.kind === "agent") return row.requester_kind === "agent" ? reasonIn(row, ctx.thread) : row.reason;
  return reasonTo(row, ctx.principal.id);
}
