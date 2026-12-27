// What the caller may open of a conversation. One conversation holds mail, texts and calls from several inboxes and numbers, and a person may see some of those and not others, so the words, the time
// and the unread count they are shown come from the newest item they may open. Asked at read time, so closing an inbox later takes the words away too. The stored row keeps one line for everybody and
// is never handed out as it is.
import { itemsOf, jsonList, num, str, strOrNull, toJson } from "./projections.ts";
import type { InboxCtx, Row } from "./projections.ts";

type Viewing = Pick<InboxCtx, "authorize">;
type Reading = Pick<InboxCtx, "authorize" | "db">;

const verdicts = new WeakMap<Viewing, Map<string, boolean>>();

/** May the caller view this inbox or number: asked once per call. */
function sees(ctx: Viewing, type: "mailbox" | "number", id: string): boolean {
  let have = verdicts.get(ctx);
  if (!have) verdicts.set(ctx, (have = new Map()));
  const key = type + ":" + id;
  let ok = have.get(key);
  if (ok === undefined) have.set(key, (ok = ctx.authorize({ perm: null, level: "view" }, { type, id }).effect === "allow"));
  return ok;
}

/** Every mailbox an item landed in: the same mail can arrive in several. */
export const boxesOf = (item: Row): string[] => [...(strOrNull(item, "mailboxId") === null ? [] : [str(item, "mailboxId")]), ...jsonList(item["alsoIn"])];

/** The mailboxes of an item that the caller may view. */
export const openBoxes = (ctx: Viewing, item: Row): string[] => boxesOf(item).filter((id) => sees(ctx, "mailbox", id));

/** Closed to the caller: an item on a number they may not view, or in no mailbox they may view. */
export function mayOpen(ctx: Viewing, item: Row): boolean {
  const number = strOrNull(item, "numberId");
  return (boxesOf(item).length === 0 || openBoxes(ctx, item).length > 0) && (number === null || sees(ctx, "number", number));
}

/** The items the caller may open, each under the first mailbox they may view, so nothing names one that is closed to them. */
export const openItemsOf = (ctx: Reading, conv: Row, where = "", ...args: unknown[]): Row[] =>
  itemsOf(ctx, conv, where, ...args)
    .filter((i) => mayOpen(ctx, i))
    .map((i) => ({ ...i, mailboxId: openBoxes(ctx, i)[0] ?? null }));

/** True when the conversation holds anything closed to the caller. Its own list of inboxes and numbers answers, so a conversation that is wholly open costs no query. */
export const partlyClosed = (ctx: Viewing, conv: Row): boolean =>
  !jsonList(conv["mailboxIds"]).every((id) => sees(ctx, "mailbox", id)) || !jsonList(conv["numberIds"]).every((id) => sees(ctx, "number", id));

/** The conversation row as this caller may have it: its last line, time and channel are those of the newest item they may open, and empty when they may open none. */
export function seenRow(ctx: Reading, conv: Row): Row {
  if (!partlyClosed(ctx, conv)) return conv;
  const newest = openItemsOf(ctx, conv).sort((a, b) => num(b, "at") - num(a, "at"))[0];
  return {
    ...conv,
    // a sender who is no contact is named after what they signed mail with, which may be closed mail
    ...(strOrNull(conv, "contactId") === null ? { displayName: str(conv, "address") } : {}),
    lastPreview: newest ? str(newest, "preview") : "",
    lastMessageAt: newest ? num(newest, "at") : 0,
    lastChannel: newest ? str(newest, "kind") : "email",
    // a closed mailbox or number is not named either
    mailboxIds: toJson(jsonList(conv["mailboxIds"]).filter((id) => sees(ctx, "mailbox", id))),
  };
}
