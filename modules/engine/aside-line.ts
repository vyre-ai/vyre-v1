// The line in the chat when an agent left a file this computer would run by itself (sandbox/src/put-aside.ts).
import type { Aside } from "../../sandbox/src/index.ts";

const MOST = 3;
/** A name an agent chose is only text: on one line, and not endless. */
const shown = (p: string): string => {
  const one = p.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");
  return one.length > 200 ? `...${one.slice(-200)}` : one;
};
const some = (lines: string[]): string =>
  lines.slice(0, MOST).join(", ") + (lines.length > MOST ? `, and ${lines.length - MOST} more` : "");

export function asideLine(asides: readonly Aside[]): string {
  const changed = asides.filter((a) => a.changed);
  const full = asides.filter((a) => a.full);
  const moved = asides.filter((a) => a.now !== null && !a.changed && !a.full);
  const left = asides.filter((a) => a.now === null && !a.full);
  return [
    ...(moved.length > 0
      ? [
          `While an agent worked, something new appeared that your computer would run by itself. Vyre renamed it, so it does not run: ${some(moved.map((a) => `${shown(a.path)} is now ${shown(a.now!.slice(a.now!.lastIndexOf("/") + 1))}`))}. If it is yours, give it its old name back.`,
        ]
      : []),
    ...(left.length > 0
      ? [
          `Vyre could not rename this, and your computer may run it by itself: ${some(left.map((a) => shown(a.path)))}. Look at it before you open a terminal or use git there.`,
        ]
      : []),
    ...(changed.length > 0
      ? [
          `This was changed while an agent worked, and from then on the agent could write in it too: ${some(changed.map((a) => shown(a.path)))}. Your computer runs it by itself, so look at it before you open a terminal or use git there.`,
        ]
      : []),
    ...(full.length > 0
      ? [
          `There is too much in this folder for Vyre to protect piece by piece, so AI tools can read it and not change it: ${some(full.map((a) => shown(a.path)))}. To let them work, add the smaller folder they need instead.`,
        ]
      : []),
  ].join(" ");
}
