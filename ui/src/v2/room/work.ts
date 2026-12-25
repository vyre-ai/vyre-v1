// The living line under a reply being written, and "Worked 4 min" under a finished one. Each opens to its steps where it is pressed.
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
export function workedView(id: string, work: Worked, open: boolean): VNode | null {
  const quick = isQuick(work);
  if (quick && !open) return null;
  return h(
    "div",
    { cls: "work" },
    quick ? null : fold("work:" + id, open, "workl", workedFor(work.secs)),
    open ? h("ul", { cls: "steps" }, work.steps.map((s) => h("li", null, h("span", null, s.title), h("small", null, s.did)))) : null,
  );
}

const dots = (): VNode[] => [h("i", null), h("i", null), h("i", null)];

/** The words so far, drawn as the saved message will be, then one line for what is being done. */
/** The three dots that say someone is still writing. */
export const writingDots = (): VNode => h("span", { cls: "dots", attrs: { "aria-hidden": "true" } }, dots());

/** `dotsAbove`: the caller has a name line and puts the dots there once words are coming, so the row is as high while it is written as when it is saved. */
export function liveBody(live: LiveNow, open: boolean, md: MdOptions, dotsAbove = false): (VNode | null)[] {
  const many = (live.steps?.length ?? 0) > 0;
  const line = !live.text ? null : many ? fold("live:" + live.by, open, "livel", live.text) : h("p", { cls: "livel" }, live.text);
  return [
    live.words ? h("div", { cls: "md livet" }, mdNodes(live.words, { ...md, streaming: true })) : null,
    dotsAbove && live.words ? (line ? h("div", { cls: "livew" }, line) : null) : h("div", { cls: "livew" }, line, writingDots()),
    open && many ? h("ul", { cls: "steps" }, (live.steps ?? []).map((s) => h("li", { cls: s.state }, h("span", null, s.label)))) : null,
  ];
}
