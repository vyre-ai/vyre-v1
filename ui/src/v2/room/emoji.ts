// Emoji in a chat: a little larger than the words, and large when a message is nothing else. How they move is emoji-move.ts.
import { h, textWithLinks, type VNode } from "./vnode.ts";

const PICTURE = String.raw`(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))[\p{Emoji_Modifier}\uFE0F]?[\u{E0020}-\u{E007F}]*`;
const JOINED = String.raw`(?:\u200D\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]?)*`;
/** One sign, also when it is made of several. Not \p{RGI_Emoji}: an older phone cannot read that, and would show no chat at all. */
const SIGN = String.raw`(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F\u20E3|${PICTURE}${JOINED})`;
const EMOJI = new RegExp(SIGN, "gu");
const ONLY = new RegExp(String.raw`^(?:${SIGN}|\s)+$`, "u");
/** Every heart beats, also the ones joined with another sign. */
const HEART = /[\u2763\u2764\u{1F493}-\u{1F49F}\u{1F90D}\u{1F90E}\u{1F5A4}\u{1F9E1}\u{1FA75}-\u{1FA77}]/u;
/** What gives light glows: fireworks, sparkles, stars, fire, sun, lamp. */
const LIGHT = /[\u2600\u2728\u2B50\u{1F31F}\u{1F320}\u{1F386}\u{1F387}\u{1F4A1}\u{1F4A5}\u{1F4AB}\u{1F525}]/u;
/** Faces bounce. The hands and people that stand between them in the list do not. */
const FACE = /^[\u2639\u263A\u{1F600}-\u{1F644}\u{1F910}-\u{1F917}\u{1F920}-\u{1F925}\u{1F927}-\u{1F92F}\u{1F970}-\u{1F976}\u{1F978}-\u{1F97A}\u{1FAE0}-\u{1FAE9}]/u;

export type Move = "beat" | "glow" | "bounce" | "pop";
const moveOf = (sign: string): Move => (HEART.test(sign) ? "beat" : LIGHT.test(sign) ? "glow" : FACE.test(sign) ? "bounce" : "pop");

export const onlyEmoji = (text: string): boolean => text.trim() !== "" && ONLY.test(text);

/** Words with each emoji in a part of its own. */
export function withEmoji(text: string): (VNode | string)[] {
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
