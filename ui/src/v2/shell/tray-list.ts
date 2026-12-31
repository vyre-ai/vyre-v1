// What the need-you panel shows: one cause one card, what has sat for days folded away, and one short line on a card. Pure.
import type { Ask } from "./types.ts";

/** After this long with nobody touching it, a card folds into the one line at the end. */
export const ASIDE_AFTER_MS = 3 * 86_400_000;

/** Work nobody has done: the person's own still open, or an agent's that was never handed in. */
export const notDone = (a: Ask): boolean => a.kind === "work" && (a.yes?.key === "complete" || (!a.yes && !!a.readIn));
export const late = (a: Ask, now: number | undefined): boolean => a.due !== undefined && now !== undefined && a.due < now;

const aged = (a: Ask, now: number | undefined): boolean => {
  const from = Math.min(a.since ?? Infinity, a.due ?? Infinity);
  return !a.urgent && !a.missed && now !== undefined && now - from > ASIDE_AFTER_MS;
};

/** The asks in their order, those of one cause together; a group is put aside only when every one in it has sat. */
export function groupsOf(asks: Ask[], now: number | undefined): { fresh: Ask[][]; aside: Ask[][] } {
  const by = new Map<string, Ask[]>();
  for (const a of asks) {
    const key = a.cause ?? `id:${a.id}`;
    const g = by.get(key);
    if (g) g.push(a);
    else by.set(key, [a]);
  }
  const fresh: Ask[][] = [];
  const aside: Ask[][] = [];
  for (const g of by.values()) (g.every((a) => aged(a, now)) ? aside : fresh).push(g);
  return { fresh, aside };
}

/** The first sentence of a text, cut at a word when it is still long. */
export function short(text: string, most = 90): string {
  const line = text.trim().split(/\n|(?<=[.!?])\s+/)[0] ?? "";
  if (line.length <= most) return line;
  const cut = line.slice(0, most);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : most).trimEnd()}\u2026`;
}
