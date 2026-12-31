// The requests that wait above the writing box. One alone shows its card. Two or more show one at a time with arrows and "1 of 3", never a stack, so they do not cover the chat.
import { askBar, barWords } from "./ask-bar.ts";
import { entries, groupView } from "./ask-group.ts";
import type { Entry } from "./ask-group.ts";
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

/** `openAsk` names the card in view; `shut:<id>` means that one is folded away. Without it, or when its card is gone, the one that was in front stays in front, and only then the first. */
function place(s: RoomState, list: Entry[]): { at: number; shut: boolean } {
  const shut = s.openAsk?.startsWith("shut:") ?? false;
  // a card of several is still the one in view when one request of it is left, and the other way round
  const find = (id: string | undefined): number => (id ? list.findIndex((e) => e.id === id || (!!e.word && "grp:" + e.word === id) || e.asks.some((a) => a.id === id)) : -1);
  const named = find(shut ? s.openAsk!.slice(5) : s.openAsk);
  return { at: Math.max(0, named >= 0 ? named : find(s.docked?.front)), shut };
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

const cardOf = (s: RoomState, e: Entry): VNode => (e.asks.length > 1 ? groupView(s, e) : (askBar(s, e.asks[0]!) ?? askView(s, e.asks[0]!)));

/** The ask bar in front of the person: the request in view, when it is one. A group is never a bar. */
export function barInFront(s: RoomState, asks: Ask[]): string | null {
  const list = entries(s, asks);
  const { at, shut } = place(s, list);
  const ask = list[at]?.asks.length === 1 ? list[at]!.asks[0]! : undefined;
  return ask && !(shut && list.length > 1) && s.askNo?.id !== ask.id && !s.holds[ask.task ?? ""]?.gone && barWords(s, ask) ? ask.id : null;
}

/** Remembers what stands in front. While a request is still being read, what shows alone may only be the first of several to arrive. */
function keep(s: RoomState, front: Entry | undefined): void {
  if (!front) return;
  const kept = (s.docked ??= { alone: {} });
  kept.front = front.id;
  if (front.asks.length === 1 && !Object.values(s.checking).some(Boolean)) kept.alone[front.asks[0]!.id] = true;
}

/** Every card stays in the page, only out of sight: what was typed into one is still there when it comes back. */
export function askCards(s: RoomState, asks: Ask[]): VNode[] {
  const list = entries(s, asks);
  const cards = list.map((e) => cardOf(s, e));
  const { at, shut } = place(s, list);
  keep(s, list[at]);
  if (list.length < 2) return cards;
  const id = list[at]!.id;
  const nav = askNav(
    list.map((e) => e.id),
    at,
    h("span", { cls: "t" }, shut ? titleOf(cards[at]!) : ""),
    button("fold", shut ? id : "shut:" + id, shut ? "Show the request" : "Fold the request away", shut ? "up1" : "down"),
  );
  return [nav, ...cards.map((card, i) => h("div", { cls: "rm-ask" + (i === at && !shut ? " open" : ""), data: { card: list[i]!.id } }, card))];
}
