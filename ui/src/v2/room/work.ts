// The line a face walks while an agent works (one stop for each step), the living line under a reply being written, and "Worked 4 min" under a finished one. Each opens to its steps where it is pressed.
import { h, type VNode } from "./vnode.ts";
import { mdNodes, type MdOptions } from "../md.ts";
import type { LiveNow, Worked } from "./queries.ts";

/** "Worked 14 sec", "Worked 4 min", "Worked 1 h 12 min"; plain "Worked" when the time was not measured. */
export function workedFor(secs: number): string {
  if (secs <= 0) return "Worked";
  if (secs < 60) return `Worked ${secs} sec`;
  const min = Math.floor(secs / 60);
  return min < 60 ? `Worked ${min} min` : `Worked ${Math.floor(min / 60)} h ${min % 60} min`;
}

const fold = (key: string, open: boolean, cls: string, label: string): VNode =>
  h("button", { cls, act: "note", data: { id: key }, attrs: { type: "button", "aria-expanded": String(open) } }, label);

// quick work stays out of the way until the message is pointed at, and takes no line of its own
const isQuick = (work: Worked): boolean => work.secs < 30 && work.steps.length < 5;

/** The button for quick work, which sits beside the name. */
export function workedHead(id: string, work: Worked, open: boolean): VNode | null {
  return isQuick(work) ? fold("work:" + id, open, "workl" + (open ? "" : " quick"), workedFor(work.secs)) : null;
}

/** What goes above the words: the line for long work, and the steps of any work once opened. */
export function workedView(id: string, work: Worked, open: boolean, nameOf: (id: string) => string = () => "Someone"): VNode | null {
  const quick = isQuick(work);
  if (quick && !open) return null;
  return h(
    "div",
    { cls: "work" },
    quick ? null : fold("work:" + id, open, "workl", workedFor(work.secs)),
    open ? h("ul", { cls: "steps" }, work.steps.map((s) => h("li", s.from ? { cls: "you" } : null, h("span", null, s.from ? `${nameOf(s.from)}: ${s.title}` : s.title), s.did ? h("small", null, s.did) : null))) : null,
  );
}

const dots = (): VNode[] => [h("i", null), h("i", null), h("i", null)];

/** The words so far, drawn as the saved message will be, then one line for what is being done. */
/** The three dots that say someone is still writing. */
export const writingDots = (): VNode => h("span", { cls: "dots", attrs: { "aria-hidden": "true" } }, dots());

/** The face on its line: a stop for each step behind it, the way still to come ahead. A new stop grows from nothing, which walks the face on; the two class names take turns so that it hops each time. */
function walk(steps: NonNullable<LiveNow["steps"]>, walker: VNode): VNode {
  return h(
    "div",
    { cls: "rail" },
    steps.map((s, i) => h("i", { cls: "stop" + (s.state === "failed" || s.state === "waiting" || s.state === "stopped" ? " " + s.state : "") + (s.you ? " you" : ""), attrs: { "aria-hidden": "true" }, data: { key: "stop" + i } })),
    h("span", { cls: "walker", data: { key: "walker" } }, walker),
    h("i", { cls: "rest", data: { key: "rest" } }),
  );
}

/** The face that walks, and its own colour, which the line takes. */
export type Walker = { face: VNode; colour: string };

const thoughtView = (live: LiveNow): VNode | null => (live.thought ? h("p", { cls: "thought" }, live.thought) : null);

/** While there are steps: the walk, and one plain sentence that opens to them. */
function walking(live: LiveNow, steps: NonNullable<LiveNow["steps"]>, open: boolean, { face, colour }: Walker): VNode {
  const now = live.now ?? "";
  return h(
    "div",
    { cls: "run " + (steps.length % 2 ? "odd" : "even"), data: { key: "run" }, vars: { "--walk": colour } },
    walk(steps, face),
    h("button", { cls: "livel", act: "note", data: { id: "live:" + live.by }, attrs: { type: "button", "aria-expanded": String(open) } }, h("span", { data: { key: now } }, now)),
  );
}

/** How a step that did not finish, or has not yet, is said, so no colour has to say it alone. */
const ENDED: Partial<Record<string, string>> = { failed: "Failed", waiting: "Waiting", stopped: "Stopped" };

const stepList = (steps: NonNullable<LiveNow["steps"]>): VNode =>
  h("ul", { cls: "steps" }, steps.map((s) => h("li", { cls: s.state + (s.you ? " you" : "") }, h("span", null, s.label), s.more ? h("small", null, s.more) : null, ENDED[s.state] ? h("small", null, ENDED[s.state] as string) : null)));

/** `walker`: the agent's face, when the caller gives it up to the line for as long as there are steps. `dotsAbove`: the caller has a name line and puts the dots there once words are coming, so the row is as high while it is written as when it is saved. */
export function liveBody(live: LiveNow, open: boolean, md: MdOptions, dotsAbove = false, walker?: Walker): (VNode | null)[] {
  const steps = live.steps ?? [];
  const many = steps.length > 0;
  const words = live.words ? h("div", { cls: "md livet" }, mdNodes(live.words, { ...md, streaming: true })) : null;
  if (many && walker) return [walking(live, steps, open, walker), open ? thoughtView(live) : null, open ? stepList(steps) : null, words];
  const opens = many || !!live.thought;
  const line = !live.text ? null : opens ? fold("live:" + live.by, open, "livel", live.text) : h("p", { cls: "livel" }, live.text);
  return [
    words,
    dotsAbove && live.words ? (line ? h("div", { cls: "livew" }, line) : null) : h("div", { cls: "livew" }, line, writingDots()),
    open ? thoughtView(live) : null,
    open && many ? stepList(steps) : null,
  ];
}
