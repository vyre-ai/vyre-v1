// The work of an agent, outside the chat: one calm line per agent above the message box for as long as it works, the view that opens beside the chat (over it on a phone),
// and the one line finished work folds into. Plain data in, a tree out: computer and phone draw the same thing, and who feeds it is not this file's business.
import { atEnd } from "./atend.ts";
import { icon, iconButton } from "./view.ts";
import { h, type VNode } from "./vnode.ts";
import { lasted, ticked } from "./work.ts";

export type StepState = "live" | "done" | "failed" | "waiting" | "stopped";

/** One thing that happened, oldest first. A thought is the AI's own summary, shown whole and never invented. `id` stays the same from one drawing to the next, so a paragraph comes in once. */
export type Flow =
  | { k: "thought"; id: string; at: number; text: string }
  | { k: "step"; id: string; label: string; state: StepState; at?: number; ms?: number; more?: string; /** a command of ours, which can go on without the agent */ cmd?: true }
  /** what a person wrote while the work went on */
  | { k: "you"; id: string; at: number; who: string; text: string };

export interface WorkRun {
  /** the one piece of work: an agent can have two at once, and each has its own line, view and Stop */
  id: string;
  /** the agent's id */
  by: string;
  /** the replies it works in, when that is not the open chat: Stop goes there */
  thread?: string;
  /** when it began, ms since 1970: with it the time ticks on its own (keepTime) */
  began?: number;
  name: string;
  face: VNode;
  /** the agent's own colour, for its line */
  colour: string;
  state: "working" | "waiting" | "needs" | "done" | "failed" | "stopped";
  /** what it does now, or what it waits for, in words: "Reading the files", "Waiting for the test run" */
  now: string;
  secs: number;
  flow: Flow[];
  /** who wrote in between, in words: "You", or the person's name */
  said(who: string): string;
  /** what comes next, when the agent said */
  next?: string[];
  mayStop: boolean;
  /** its command may go on alone: only where the moved command then shows with a Stop */
  mayMove?: boolean;
}

/** A command that goes on without its agent. */
export interface LeftRun { id: string; name: string; /** null: the viewer is not told whose it is */ face: VNode | null; began: number; secs: number; mayStop: boolean; what?: string }

const going = (r: WorkRun): boolean => r.state === "working" || r.state === "waiting" || r.state === "needs";

export const whose = (r: WorkRun): Record<string, string> => ({ id: r.id, agent: r.by, ...(r.thread ? { thread: r.thread } : {}) });

const stopButton = (r: WorkRun): VNode | null =>
  r.mayStop && going(r) ? h("button", { cls: "wk-stop", act: "work-stop", data: whose(r), attrs: { type: "button", "aria-label": "Stop " + r.name } }, "Stop") : null;

/** Only while a command runs. It keeps its place from the start and shows after a few seconds (dock.css), so quick commands do not make the line jump. */
export const moveButton = (r: WorkRun): VNode | null => {
  const cmd = r.mayStop && r.mayMove && going(r) ? r.flow.find((e) => e.k === "step" && e.state === "live" && e.cmd) : undefined;
  return cmd ? h("button", { cls: "wk-stop wk-move", act: "queued-move", data: { ...whose(r), key: "move:" + cmd.id }, attrs: { type: "button", title: "Ctrl+B", "aria-label": `Move to background: ${r.name}` } }, "Move to background") : null;
};

const line = (r: WorkRun, open: boolean): VNode =>
  h(
    "div",
    { cls: "wk-line " + r.state, data: { key: "wk:" + r.id }, vars: { "--walk": r.colour } },
    h(
      "button",
      { cls: "wk-open", act: "work-open", data: { id: r.id }, attrs: { type: "button", "aria-expanded": String(open) } },
      // the face hops once when what it does changes
      h("span", { cls: "wk-face", data: { key: r.now } }, r.face),
      // only who and what are announced; the time ticks outside
      h("span", { cls: "wk-said-line", attrs: { role: "status" } }, h("b", null, r.name), h("span", { cls: "wk-now", data: { key: "now:" + r.now } }, r.now)),
      r.secs > 0 ? h("span", { cls: "wk-time", data: r.began ? { began: String(r.began) } : {} }, lasted(r.secs)) : null,
      icon("down"),
    ),
    moveButton(r),
    stopButton(r),
  );

/** It has no view to open, only its time and its own Stop. */
const leftLine = (r: LeftRun): VNode =>
  h(
    "div",
    { cls: "wk-line wk-left", data: { key: "bg:" + r.id } },
    h("span", { cls: "wk-open" }, h("span", { cls: "wk-face" }, r.face), h("span", { cls: "wk-said-line", attrs: { role: "status" } }, h("b", null, r.name), h("span", { cls: "wk-now" }, "Running in the background")), h("span", { cls: "wk-time", data: { began: String(r.began) } }, lasted(r.secs))),
    r.mayStop ? h("button", { cls: "wk-stop", act: "bg-stop", data: { id: r.id }, attrs: { type: "button", "aria-label": `Stop what ${r.name} left running` } }, "Stop") : null,
  );

/** The lines above the box: one for each agent still at work, then one for each command that goes on in the background. `open` is whose view stands beside the chat. */
export function dockView(runs: WorkRun[], open: string | null, left: LeftRun[] = []): VNode | null {
  const on = runs.filter(going);
  return on.length || left.length ? h("div", { cls: "wk-dock" }, on.map((r) => line(r, r.id === open)), left.map(leftLine)) : null;
}

/** What is left of finished work in the chat: "Worked 12 min, 9 steps", which opens the same view again. */
export function doneLine(by: string, secs: number, steps: number): VNode {
  const count = steps ? `, ${steps} ${steps === 1 ? "step" : "steps"}` : "";
  return h("button", { cls: "wk-done", act: "work-open", data: { id: by }, attrs: { type: "button" } }, (secs > 0 ? "Worked " + lasted(secs) : "Worked") + count);
}

const SAID: Partial<Record<StepState, string>> = { failed: "Failed", waiting: "Waiting", stopped: "Stopped" };

/** A step that took a while says how long. */
const SLOW_MS = 10_000;

const entry = (e: Flow, said: WorkRun["said"]): VNode => {
  if (e.k === "thought") return h("li", { cls: "wk-thought", data: { key: e.id } }, e.text);
  if (e.k === "you") return h("li", { cls: "wk-you", data: { key: e.id } }, h("span", null, `${said(e.who)}: ${e.text}`));
  const ended = SAID[e.state];
  const took = e.ms !== undefined && e.ms >= SLOW_MS ? lasted(Math.round(e.ms / 1000)) : null;
  return h("li", { cls: "wk-step " + e.state, data: { key: e.id } }, h("span", null, e.label), took ? h("span", { cls: "wk-took" }, took) : null, e.more ? h("small", null, e.more) : null, ended ? h("small", { cls: "wk-said" }, ended) : null);
};

/** A step that is running and says what the line says is not written twice. */
const saidAlready = (r: WorkRun): boolean => r.flow.some((e) => e.k === "step" && e.state === "live" && e.label === r.now);

/** What happened so far, what happens now and what comes next. */
export function workBody(r: WorkRun): VNode {
  return h(
    "div",
    { cls: "wk-did" },
    h("ol", { cls: "wk-list" }, r.flow.map((e) => entry(e, r.said))),
    going(r) && !saidAlready(r) ? h("p", { cls: "wk-at", data: { key: "at:" + r.now } }, h("span", null, r.now)) : null,
    going(r) && r.next?.length ? h("div", { cls: "wk-next", data: { key: "next" } }, h("h3", null, "Next"), h("ul", null, r.next.map((n) => h("li", null, n)))) : null,
  );
}

/** The view beside the chat. It follows the newest until the reader scrolls up (holdFollow). */
export function workPanel(r: WorkRun): VNode {
  const title = "What " + r.name + (going(r) ? " is doing" : " did");
  return h(
    "aside",
    { cls: "wk-panel " + r.state, data: { key: "wk-panel:" + r.id }, attrs: { "aria-label": title } },
    h(
      "header",
      { cls: "wk-head" },
      h("b", null, title),
      r.state === "needs" ? h("span", { cls: "wk-needs" }, "Needs you") : r.secs > 0 ? h("span", { cls: "wk-time", data: r.began && going(r) ? { began: String(r.began) } : {} }, lasted(r.secs)) : null,
      h("span", { cls: "wk-gap" }),
      stopButton(r),
      iconButton("work-close", "Close", "close"),
    ),
    h("div", { cls: "wk-body" }, workBody(r)),
  );
}

/** Call before a redraw, then call what it returns: a view that was at its end stays there, one scrolled up is left alone. A view that was not open starts at its end. */
export function holdFollow(root: Element): () => void {
  const was = root.querySelector(".wk-body");
  const end = !was || atEnd(was);
  return () => {
    const body = root.querySelector(".wk-body");
    if (body && end) body.scrollTop = body.scrollHeight;
  };
}

/** The seconds move without the chat being drawn again. Both the time and the wait are the host's. Returns the call that stops it. */
export function keepTime(root: ParentNode, now: () => number, later: (ms: number, fn: () => void) => () => void): () => void {
  const tick = (): void => {
    for (const el of Array.from(root.querySelectorAll(".wk-time[data-began]") as ArrayLike<HTMLElement>)) {
      const secs = Math.max(0, Math.round((now() - Number(el.dataset["began"])) / 1000));
      const next = el.dataset["short"] ? ticked(secs) : lasted(secs);
      if (el.textContent !== next) el.textContent = next;
    }
    off = later(1000, tick);
  };
  let off = later(1000, tick);
  return () => off();
}
