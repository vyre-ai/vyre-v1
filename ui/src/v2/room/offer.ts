// The offer to watch beside the chat: a card with the name, the reason, a small picture and a button. Nothing opens until it is pressed, and its cross puts it away for good on this device, leaving a plain line. One card for one thing, its newest.
import { h, type VNode } from "./vnode.ts";
import type { Message } from "./queries.ts";
import { iconButton, type RoomState } from "./view.ts";

type Line = Extract<Message, { k: "line" }>;

const newestByList = new WeakMap<Message[], Set<string>>();

function newest(messages: Message[]): Set<string> {
  let ids = newestByList.get(messages);
  if (!ids) {
    const byThing = new Map<string, string>();
    for (const m of messages) if (m.k === "line" && m.offer && m.open) byThing.set(m.open.id, m.id);
    ids = new Set(byThing.values());
    newestByList.set(messages, ids);
  }
  return ids;
}

/** The thing the side shows large in this chat, if it shows one. */
export const shownHere = (s: RoomState): { id: string; title: string } | undefined => s.shown?.get(s.view?.thread.id ?? "");

/** Pressed: the thing stands beside the chat, and its offer is a plain line from now on. A later one for the same thing is a card again. */
export function takeOffer(s: RoomState, id: string, title: string): void {
  if (!s.view) return;
  (s.shown ??= new Map()).set(s.view.thread.id, { id, title });
  s.taken ??= new Set();
  for (const m of s.view.messages) if (m.k === "line" && m.offer && m.open?.id === id) s.taken.add(m.id);
}

export function offerView(s: RoomState, m: Line & { offer: NonNullable<Line["offer"]>; open: NonNullable<Line["open"]> }, sideOpen: boolean): VNode {
  const { id } = m.open;
  const title = m.open.title ?? "";
  const data = { id, title };
  // no card: with the side open or after it was taken, the line shows it beside; an older offer is the ordinary line that opens it
  const beside = sideOpen || !!s.taken?.has(m.id);
  if (beside || !s.view || s.offersAway?.has(m.id) || !newest(s.view.messages).has(m.id))
    return h("button", { cls: "ref", act: beside ? "show-beside" : "open-ref", data, attrs: { type: "button" } }, h("em", null, m.text));
  const over = m.offer.page && !(s.view.live ?? s.live);
  return h(
    "div",
    { cls: "offer", data: { key: "offer:" + m.id } },
    h("div", { cls: "offer-mini", data: { key: "mini:" + id, mini: id }, attrs: { "aria-hidden": "true", inert: "" } }),
    h("div", { cls: "offer-words" }, h("b", null, title || "A page"), m.offer.why ? h("span", null, m.offer.why) : null),
    h("button", { cls: "offer-go", act: "show-beside", data, attrs: { type: "button" } }, over ? "See the finished page" : "Open beside"),
    iconButton("offer-away", "Set aside", "close", { cls: "qaway", data: { id: m.id } }),
  );
}
