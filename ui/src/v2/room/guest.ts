// What a guest finds in a chat. A guest is someone from outside who was let into this one chat, so everything Vyre would refuse them is not drawn at all.
// It is a list of what they may press, never of what they may not: a new button stays hidden from guests until somebody adds it here. The server decides either way (kernel guest-caps.ts).
import { h, hasCls } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

/** What the server says this guest may do in the open chat. "asking" until it has answered. */
export type GuestLevel = "asking" | "none" | "view" | "reply";

const MAY: ReadonlySet<string> = new Set(["thread", "note", "dismiss", "mcopy", "earlier", "chapter", "pick-day"]);
/** And what needs a say in the chat: the server lets a guest who may write do these to messages. */
const WRITES: ReadonlySet<string> = new Set([
  "send",
  "pick-option",
  "heart",
  "reply",
  "quotecancel",
  "msgmenu",
  "msgedit",
  "editsave",
  "editcancel",
  "msgdel",
  "msgundo",
]);

export const guestMay = (act: string, level: GuestLevel): boolean =>
  MAY.has(act) || (WRITES.has(act) && level === "reply");

/** The room as a guest sees it: no button they may not press, no request for an OK, and the message box only when they may write. */
export function forGuest(n: VNode, level: GuestLevel): VNode {
  const children = n.children.flatMap((c): (VNode | string)[] => {
    if (typeof c === "string") return [c];
    if (hasCls(c, "askc") || (c.act !== undefined && !guestMay(c.act, level))) return [];
    if (hasCls(c, "rm-comp") && level !== "reply")
      return level === "view" ? [h("p", { cls: "rm-empty" }, "You can read this chat, but not write in it.")] : [];
    return [forGuest(c, level)];
  });
  return { ...n, children };
}
