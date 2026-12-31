// Emoji in what a person said: a little larger than the words, and large with no bubble when there is nothing else. Large ones move once as they come, and any moves again when pressed.
import { h, textWithLinks, type VNode } from "./vnode.ts";

const EMOJI = /\p{RGI_Emoji}/gv;
const ONLY = /^(?:\p{RGI_Emoji}|\s)+$/v;
/** Every heart beats, also the ones joined with another sign. */
const HEART = /[\u2763\u2764\u{1F493}-\u{1F49F}\u{1F90D}\u{1F90E}\u{1F5A4}\u{1F9E1}\u{1FA75}-\u{1FA77}]/u;
/** What gives light glows: fireworks, sparkles, stars, fire, sun, lamp. */
const LIGHT = /[\u2600\u2728\u2B50\u{1F31F}\u{1F320}\u{1F386}\u{1F387}\u{1F4A1}\u{1F4A5}\u{1F4AB}\u{1F525}]/u;

const moveOf = (sign: string): string => (HEART.test(sign) ? "beat" : LIGHT.test(sign) ? "glow" : "pop");

export const onlyEmoji = (text: string): boolean => text.trim() !== "" && ONLY.test(text);

function withEmoji(text: string): (VNode | string)[] {
  const out: (VNode | string)[] = [];
  let last = 0;
  for (const m of text.matchAll(EMOJI)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("span", { cls: "rm-emo " + moveOf(m[0]), act: "emoji" }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** What a person said, in its bubble. */
export function bubble(text: string): VNode {
  const words = textWithLinks(text).flatMap((part) => (typeof part === "string" ? withEmoji(part) : [part]));
  return h("div", { cls: "bub" + (onlyEmoji(text) ? " big" : "") }, words);
}

/** A press plays the movement once more. */
export function moveAgain(el: HTMLElement): void {
  el.classList.add("again"); // from now on without the wait it has on arrival
  for (const a of el.getAnimations()) {
    a.currentTime = 0;
    a.play();
  }
}
