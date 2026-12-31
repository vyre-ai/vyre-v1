// What a chat shows before it has been read: the words just said to it, and the dots where the answer will come. Nothing is asked of the server to draw this.
import { bubble } from "./emoji.ts";
import { ticks } from "./ticks.ts";
import { h, type VNode } from "./vnode.ts";
import { writingDots } from "./work.ts";

export function firstWords(words: readonly string[]): VNode[] {
  return words.map((text, i) => h("div", { cls: "msg mine", data: { mk: "first-" + i } }, h("div", null, bubble(text), h("div", { cls: "tm", attrs: { role: "status" } }, ticks("sending"))))).concat(words.length ? [h("div", { cls: "msg live", data: { mk: "first-dots" } }, h("div", { cls: "bd" }, h("div", { cls: "livew", attrs: { role: "status", "aria-label": "An answer is being written" } }, writingDots())))] : []);
}
