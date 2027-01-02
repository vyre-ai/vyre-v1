// "Worked 4 min" under a finished reply, which opens to its steps where it is pressed, and the dots of a reply still being written.
import { h, type VNode } from "./vnode.ts";
import type { Worked } from "./queries.ts";
import { saidTimes } from "../../../../lib/tool-said.ts";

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

// steps that only keep the agent's own place: they are in the opened list and say nothing about what got done
const OWN_KEEPING = /^(Noted what is left to do|Looked for the right tool)/;

/** What was done, in a few words: "read 3 files, ran 2 commands and 4 more". Empty when the steps have no words to say. */
export function didWhat(work: Worked): string {
  const kinds = new Map<string, number>();
  for (const s of work.steps) {
    if (s.from || s.failed || OWN_KEEPING.test(s.one ?? s.title) || /^(A step|Used a tool|\d+ steps)/.test(s.one ?? s.title)) continue;
    // the file's own name is in the opened list; the line says what kind of thing was done
    const say = (s.one ?? s.title).replace(/^(Read|Edited) [^ ]+\.\w+$/, "$1 a file");
    kinds.set(say, (kinds.get(say) ?? 0) + (s.n ?? 1));
  }
  const all = [...kinds];
  const said = all.slice(0, 2).map(([say, n]) => saidTimes(say, n));
  const rest = all.slice(2).reduce((sum, [, n]) => sum + n, 0);
  const words = said.map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join(", ");
  return words && rest ? `${words} and ${rest} more` : words;
}

/** The whole line: how long, and what was done. A step that did not work is not counted here: why it did not is not kept, and a number alone says nothing. The opened list marks it. */
export function workedLine(work: Worked): string {
  const what = didWhat(work);
  return workedFor(work.secs) + (what ? `: ${what}` : "");
}

const fold = (key: string, open: boolean, cls: string, label: string): VNode =>
  h("button", { cls, act: "note", data: { id: key }, attrs: { type: "button", "aria-expanded": String(open) } }, label);

// Quick work stays out of the way until the message is pointed at, and takes no line of its own. A command is something the agent did on a computer, so its line always shows, as on the phone.
const ranCommand = (work: Worked): boolean => work.steps.some((s) => !s.failed && /^Ran (a|\d+) commands?\b/.test(s.title));
const isQuick = (work: Worked): boolean => work.secs < 30 && work.steps.reduce((all, s) => all + (s.n ?? 1), 0) < 5 && !ranCommand(work);

/** The button for quick work, which sits beside the name. */
export function workedHead(id: string, work: Worked, open: boolean): VNode | null {
  return isQuick(work) ? fold("work:" + id, open, "workl" + (open ? "" : " quick"), workedFor(work.secs)) : null;
}

/** One step's words. A step that touched a thing of ours is a button that opens it; the rest are plain words and do not look pressable. */
function stepRow(s: Worked["steps"][number], nameOf: (id: string) => string): (VNode | null)[] | VNode {
  const words = [h("span", null, s.from ? `${nameOf(s.from)}: ${s.title}` : s.title), s.did ? h("small", null, s.did) : null];
  return s.ref ? h("button", { cls: "step-open", act: "open-ref", data: { id: s.ref, title: s.title }, attrs: { type: "button" } }, words) : words;
}

/** What goes above the words: the line for long work, and the steps of any work once opened. */
export function workedView(id: string, work: Worked, open: boolean, nameOf: (id: string) => string = () => "Someone"): VNode | null {
  const quick = isQuick(work);
  if (quick && !open) return null;
  return h(
    "div",
    { cls: "work" },
    quick ? null : fold("work:" + id, open, "workl", workedLine(work)),
    open ? h("ul", { cls: "steps" }, work.steps.map((s) => h("li", s.from ? { cls: "you" } : s.failed ? { cls: "failed" } : null, stepRow(s, nameOf)))) : null,
  );
}

const dots = (): VNode[] => [h("i", null), h("i", null), h("i", null)];

/** The three dots that say someone is still writing. */
export const writingDots = (): VNode => h("span", { cls: "dots", attrs: { "aria-hidden": "true" } }, dots());
