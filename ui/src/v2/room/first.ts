// What a chat shows before it has been read: the words just said to it, and that they are being worked on. Nothing is asked of the server to draw this.
import { h, textWithLinks, type VNode } from "./vnode.ts";

export function firstWords(words: readonly string[]): VNode[] {
  return words.map((text, i) => h("div", { cls: "msg mine", data: { mk: "first-" + i } }, h("div", null, h("div", { cls: "bub" }, textWithLinks(text)), h("div", { cls: "tm", attrs: { role: "status" } }, "Working on it"))));
}
