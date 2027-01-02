// The request card, as drawn in prototype/vyre-chat-feel.html ("The ask cards"): the asking agent's face and the title on top,
// then what is being agreed to, then the buttons. Every kind of request (approve, choose, key, sign in, access) takes this shell.
import { COLOURS } from "../faces/shapes.ts";
import { recipe } from "../faces/index.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const has = (v: VNode | string, cls: string): v is VNode => typeof v !== "string" && (v.cls ?? "").split(" ").includes(cls);

const words = (v: VNode | string | undefined): string => (v === undefined ? "" : typeof v === "string" ? v : v.children.map((k) => words(k as VNode | string)).join(""));
/** A name is said once on a card: a title that already says who asks gets no second line saying it. */
const again = (title: string, sub: string): boolean => !!sub && ` ${title} `.replace(/[^\p{L}\p{N}]+/gu, " ").includes(` ${sub.split(" ")[0]} `);

/** Puts a card's parts (face, words, buttons) under a header, a body and a footer. `by` colours the card, `name` is who asks, `urgent` says so before the title. */
export function vak(card: VNode, by: string, name: string, urgent = false): VNode {
  const asker = card.children.find((k): k is VNode => has(k, "askby"));
  const inner = card.children.find((k): k is VNode => typeof k !== "string" && k.tag === "div" && !has(k, "askby"));
  if (!asker || !inner) return card;
  const title = inner.children.find((k): k is VNode => typeof k !== "string" && k.tag === "b");
  const foot = inner.children.find((k): k is VNode => has(k, "prb"));
  const away = card.children.find((k): k is VNode => has(k, "qaway"));
  const rest = inner.children.filter((k) => k !== title && k !== foot);
  const sub = again(words(title), name) ? "" : name;
  return h(
    "div",
    { cls: "askc vak", data: { ...card.data }, vars: { "--vk": tint(by) } },
    h("header", null, asker.children[0] ?? null, h("div", null, title && urgent ? { ...title, children: [h("em", { cls: "urg" }, "Urgent"), " ", ...title.children] } : title ?? null, sub ? h("span", { cls: "s" }, sub) : null), away ?? null),
    rest.length ? h("div", { cls: inner.cls ? "bd " + inner.cls : "bd" }, rest) : null,
    foot ?? null,
  );
}

const tint = (by: string | undefined): string => (by ? COLOURS[recipe(by).colour]?.body : undefined) ?? "#8e8e93";

/** The same shell for a card that is not a request: a job made in the chat, or the job an automation gave. */
export function vakCard(c: { cls: string; data: Record<string, string>; by?: string; face: VNode; title: string; sub: string; body: (VNode | null)[]; buttons: VNode[] }): VNode {
  const body = c.body.filter((v): v is VNode => !!v);
  return h(
    "div",
    { cls: "askc vak " + c.cls, data: c.data, vars: { "--vk": tint(c.by) } },
    h("header", null, c.face, h("div", null, h("b", null, c.title), again(c.title, c.sub) ? null : h("span", { cls: "s" }, c.sub))),
    body.length ? h("div", { cls: "bd" }, body) : null,
    c.buttons.length ? h("div", { cls: "prb" }, c.buttons) : null,
  );
}

/** A yes that can not be taken back is held down, not pressed (hold-bar.ts). */
export const needsHold = (words: string): boolean => /\b(delete|remove|erase|wipe|revoke|destroy|pay)\b/i.test(words);
