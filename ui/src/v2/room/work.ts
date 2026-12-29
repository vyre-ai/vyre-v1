// "Worked 4 min" under a finished reply, which opens to its steps where it is pressed, and the dots of a reply still being written.
import { h, type VNode } from "./vnode.ts";
import type { Worked } from "./queries.ts";

/** How long, in words: "14 sec", "4 min", "1 h 12 min". */
export function lasted(secs: number): string {
  if (secs < 60) return `${secs} sec`;
  const min = Math.floor(secs / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** The time that counts while something runs, short: "23 s", then as lasted says it. */
export const ticked = (secs: number): string => (secs < 60 ? `${secs} s` : lasted(secs));

/** "Worked 14 sec", "Worked 4 min"; plain "Worked" when the time was not measured. */
export const workedFor = (secs: number): string => (secs <= 0 ? "Worked" : "Worked " + lasted(secs));

const failedIn = (work: Worked): number => work.steps.filter((s) => s.failed).length;

/** The whole line: how long, and how many steps did not work when some did not. */
export function workedLine(work: Worked): string {
  const bad = failedIn(work);
  return workedFor(work.secs) + (bad ? `, ${bad} ${bad === 1 ? "step" : "steps"} did not work` : "");
}

const fold = (key: string, open: boolean, cls: string, label: string): VNode =>
  h("button", { cls, act: "note", data: { id: key }, attrs: { type: "button", "aria-expanded": String(open) } }, label);

// quick work stays out of the way until the message is pointed at (unless a step did not work), and takes no line of its own
const isQuick = (work: Worked): boolean => work.secs < 30 && work.steps.reduce((all, s) => all + (s.n ?? 1), 0) < 5;

/** The button for quick work, which sits beside the name. */
export function workedHead(id: string, work: Worked, open: boolean): VNode | null {
  return isQuick(work) ? fold("work:" + id, open, "workl" + (open || failedIn(work) ? "" : " quick"), workedLine(work)) : null;
}

/** What goes above the words: the line for long work, and the steps of any work once opened. */
export function workedView(id: string, work: Worked, open: boolean, nameOf: (id: string) => string = () => "Someone"): VNode | null {
  const quick = isQuick(work);
  if (quick && !open) return null;
  return h(
    "div",
    { cls: "work" },
    quick ? null : fold("work:" + id, open, "workl", workedLine(work)),
    open ? h("ul", { cls: "steps" }, work.steps.map((s) => h("li", s.from ? { cls: "you" } : s.failed ? { cls: "failed" } : null, h("span", null, s.from ? `${nameOf(s.from)}: ${s.title}` : s.title), s.did ? h("small", null, s.did) : null))) : null,
  );
}

const dots = (): VNode[] => [h("i", null), h("i", null), h("i", null)];

/** The three dots that say someone is still writing. */
export const writingDots = (): VNode => h("span", { cls: "dots", attrs: { "aria-hidden": "true" } }, dots());
