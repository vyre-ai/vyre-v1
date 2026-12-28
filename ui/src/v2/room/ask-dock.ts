// The requests that wait above the writing box. One alone shows its card. Two or more show one at a time with arrows and "1 of 3", never a stack, so they do not cover the chat.
import type { Message } from "./queries.ts";
import { askView, icon } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** The card's own first bold words, so the folded row can never say something else than the card it opens. */
function titleOf(node: VNode | string): string {
  if (typeof node === "string") return "";
  if (node.tag === "b") return node.children.filter((c): c is string => typeof c === "string").join("");
  for (const c of node.children) {
    const found = titleOf(c);
    if (found) return found;
  }
  return "";
}

/** `openAsk` names the card in view; `shut:<id>` means that one is folded away. A card that is gone gives its place to the first. */
function place(openAsk: string | undefined, asks: Ask[]): { at: number; shut: boolean } {
  const shut = openAsk?.startsWith("shut:") ?? false;
  const id = shut ? openAsk!.slice(5) : openAsk;
  return { at: Math.max(0, asks.findIndex((a) => a.id === id)), shut };
}

function button(key: string, to: string, label: string, name: string): VNode {
  return h("button", { cls: "rm-askgo", act: "askopen", data: { id: to }, attrs: { type: "button", id: "rm-ask" + key, "aria-label": label } }, icon(name));
}

/** The arrows and "1 of 3" over the request in view; the phone draws the same one (card.ts). `more` is what a screen adds after them. */
export function askNav(ids: string[], at: number, ...more: VNode[]): VNode {
  const step = (by: number): string => ids[(at + by + ids.length) % ids.length]!;
  return h(
    "div",
    { cls: "rm-asknav" },
    button("prev", step(-1), "Previous request", "prev"),
    h("span", { cls: "n", attrs: { "aria-live": "polite" } }, `${at + 1} of ${ids.length}`),
    button("next", step(1), "Next request", "next"),
    ...more,
  );
}

/** Every card stays in the page, only out of sight: what was typed into one is still there when it comes back. */
export function askCards(s: RoomState, asks: Ask[]): VNode[] {
  if (asks.length < 2) return asks.map((a) => askView(s, a));
  const { at, shut } = place(s.openAsk, asks);
  const cards = asks.map((a) => askView(s, a));
  const id = asks[at]!.id;
  const nav = askNav(
    asks.map((a) => a.id),
    at,
    h("span", { cls: "t" }, shut ? titleOf(cards[at]!) : ""),
    button("fold", shut ? id : "shut:" + id, shut ? "Show the request" : "Fold the request away", shut ? "up1" : "down"),
  );
  return [nav, ...cards.map((card, i) => h("div", { cls: "rm-ask" + (i === at && !shut ? " open" : ""), data: { card: asks[i]!.id } }, card))];
}
