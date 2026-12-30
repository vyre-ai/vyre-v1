// What a goal's standing permission really allows, in words. The Gate reads the act and the target (alwaysCovered in modules/gate/handlers/grants.ts); the label is whatever the agent that drafted the goal wrote,
// so it only ever stands beside these words and never in place of them.
import { ANY_TARGET } from "./grants.ts";
import { HOLD_PHRASES } from "./hold-phrases.ts";
import { visibleText } from "./visible-text.ts";

/** `all` is said when nothing is named, `part` before the word that every reached place has in its name. */
const ACTS: Readonly<Record<string, { does: string; all: string; part: string }>> = {
  send: { does: "Send anything", all: "to anyone", part: "to every address or place" },
  post: { does: "Post anything", all: "anywhere", part: "in every place" },
  push_protected: { does: "Change protected code", all: "in any repository", part: "in every repository or branch" },
  site_promote: { does: "Put a site on the public internet", all: "for any site", part: "for every site" },
  signature_send: { does: "Send documents for signature", all: "to anyone", part: "to every address or place" },
};
/** Quote marks in the agent's words would let them end the quote and go on as if Vyre said the rest. */
const QUOTES = /["\u201c-\u201f\u00ab\u00bb\u2033\u2036\u275d\u275e\u301d-\u301f\uff02]/g;
const quoted = (words: string, max: number): string => `"${visibleText(words, max).replace(QUOTES, "'")}"`;
const LABEL_MAX = 80;
const TARGET_MAX = 254;
const own = <T>(of: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(of, key) ? of[key] : undefined);

/** "Send anything to anyone, noted as "Weekly letter"". An act nobody wrote words for is named as it is, and one that cannot be read says so: never less than what is allowed. */
export function allowsWords(p: { act?: unknown; target?: unknown; label?: unknown }): string {
  const said = typeof p.label === "string" ? p.label.trim() : "";
  const noted = said ? `, noted as ${quoted(said, LABEL_MAX)}` : "";
  if (typeof p.act !== "string" || typeof p.target !== "string") return `Something this page can not name${noted}`;
  const { does, all, part } = own(ACTS, p.act) ?? { does: `Act (${visibleText(p.act, LABEL_MAX)})`, all: "anywhere", part: "in every place" };
  if (p.target === ANY_TARGET) return `${does} ${all}${noted}`;
  // a tool's name covers whatever that tool reaches
  const tool = own(HOLD_PHRASES, p.target);
  if (tool) return `${tool.charAt(0).toUpperCase()}${tool.slice(1)}, ${all}${noted}`;
  if (p.target.includes("@")) return `${does} to ${visibleText(p.target, TARGET_MAX)}${noted}`;
  return `${does} ${part} with ${quoted(p.target, TARGET_MAX)} in its name${noted}`;
}

type Allowed = Parameters<typeof allowsWords>[0];
const reach = (p: Allowed): number => (p.target === ANY_TARGET ? 0 : typeof p.act !== "string" || typeof p.target !== "string" ? 1 : p.target.includes("@") ? 3 : 2);

/** Every permission in words, each once: the same one under another note allows nothing more. What reaches furthest comes first: a card that names only a few must not leave the widest one out. */
export function allowsList(permissions: unknown): string[] {
  const all = (Array.isArray(permissions) ? permissions : []).map((p: unknown) => (p && typeof p === "object" ? p : {}) as Allowed);
  const seen = new Set<string>();
  const once = all.filter((p) => {
    if (typeof p.act !== "string" || typeof p.target !== "string") return true;
    const same = JSON.stringify([p.act, p.target]);
    return !seen.has(same) && seen.add(same);
  });
  return once.sort((a, b) => reach(a) - reach(b)).map(allowsWords);
}

/** Said beside the words above: a goal's yes to sending still stops at a place or a link its owner never saw (modules/gate/handlers/goal-send.ts). */
export const stillAsks = (words: readonly string[]): string => (words.some((w) => /^(Send|Post) /.test(w)) ? "A new address or link still asks you first." : "");
