// The date held at the top of a chat while it is scrolled, and the way to another day: a press on it opens the computer's own calendar.
import { dayIn, deviceZone } from "../../../../lib/zones.ts";
import { addOlder, beforeOf, withOlder, type FindDeps } from "./find.ts";
import type { Message } from "./queries.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";

export interface HeldDate {
  label: string;
  shown: boolean;
  /** older messages are being read for the day that was picked */
  finding?: boolean;
}

/** How long the date stays after the last scroll. */
export const HELD_MS = 1500;
/** A day line this close under the top edge is the day being read. */
const NEAR = 40;
const DAY_MS = 86_400_000;

const words = (d: HeldDate | undefined): string => (d?.finding ? "Looking for that day" : (d?.label ?? ""));

export const dateView = (s: RoomState): VNode =>
  h(
    "div",
    { cls: "rm-date" + (s.date?.shown ? " on" : "") },
    h("button", { cls: "rm-dateb", act: "pick-day", attrs: { type: "button", title: "Go to a date" } }, words(s.date)),
    // the calendar hangs under this field; the button is what a person sees and presses
    h("input", { attrs: { id: "rm-day", type: "date", tabindex: "-1", "aria-label": "Go to a date" } }),
  );

/** The day a date field says ("2026-12-29"), counted as `dayIn` counts; null for an empty or half-typed one. */
export function dayOf(value: string): number | null {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + "T00:00:00Z") : NaN;
  return Number.isNaN(ms) ? null : ms / DAY_MS;
}

/** The first message on or after a day, and some after it, as not every item is drawn; the newest one when nothing was said since. */
export function firstOn(messages: Message[], day: number, zone: string): string[] {
  const drawn = messages.filter((m) => !(m.k === "ask" && !m.answered));
  const at = drawn.findIndex((m) => m.ts !== undefined && dayIn(m.ts, zone) >= day);
  return (at < 0 ? drawn.slice(-1) : drawn.slice(at, at + 5)).map((m) => m.id);
}

/** Goes to a day, reading back as far as that day when it is not here yet. */
export function createDayJump(d: Omit<FindDeps, "later">): (value: string) => Promise<void> {
  const { state, repaint } = d;
  let asked = 0;
  return async (value) => {
    const day = dayOf(value);
    const view = state.view;
    if (day === null || !view) return;
    const mine = ++asked;
    const thread = view.thread.id;
    const zone = deviceZone();
    const here = (): boolean => mine === asked && state.view?.thread.id === thread;
    const all = (): Message[] => withOlder(state.back, state.view?.messages ?? []);
    const reached = (): boolean => all().some((m) => m.ts !== undefined && dayIn(m.ts, zone) < day);
    try {
      let before = beforeOf(state.back, view);
      while (before !== null && !reached()) {
        if (!state.date?.finding) {
          state.date = { label: state.date?.label ?? "", shown: true, finding: true };
          repaint();
        }
        const got = (await d.data().get("room.older", { thread, before })) as { messages: Message[]; before: number | null };
        if (!here()) return;
        addOlder(state, thread, got.messages, got.before);
        before = got.before;
      }
      state.jump = firstOn(all(), day, zone);
    } catch {
      if (!here()) return;
      state.notice = "Older messages could not be read.";
    }
    if (state.date?.finding) state.date = { label: state.date.label, shown: false };
    repaint();
  };
}

export interface Holding {
  /** The chat was scrolled. `end`: it stands at its newest message, where the date says nothing new. */
  scrolled(sc: HTMLElement, end: boolean): void;
  /** Opens the calendar under the date. */
  open(): void;
}

/** Keeps the date right while the chat moves. It is written in the state too, so a redraw in the middle of a scroll draws the same. */
export function holdDate(root: HTMLElement, state: RoomState, later: (ms: number, fn: () => void) => () => void, now: () => number): Holding {
  let cancel = (): void => {};
  const draw = (): void => {
    const box = root.querySelector<HTMLElement>(".rm-date");
    const b = box?.querySelector<HTMLElement>(".rm-dateb");
    if (!box || !b) return;
    box.classList.toggle("on", !!state.date?.shown);
    if (b.textContent !== words(state.date)) b.textContent = words(state.date);
  };
  const rest = (): void => {
    cancel();
    cancel = later(HELD_MS, () => {
      if (!state.date?.shown || state.date.finding) return;
      // someone who is on it, or in its calendar, is about to press it
      if (root.querySelector(".rm-date:is(:hover, :focus-within)")) return rest();
      state.date = { ...state.date, shown: false };
      draw();
    });
  };
  const dayAt = (sc: HTMLElement): string => {
    const edge = sc.getBoundingClientRect().top + NEAR;
    const lines = sc.querySelectorAll<HTMLElement>(".day[data-day]");
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.getBoundingClientRect().top <= edge) return lines[i]!.dataset["day"] ?? "";
    return "";
  };
  /** The "since you were here" line stands where the date would be. */
  const sinceUnder = (sc: HTMLElement): boolean => {
    const pill = root.querySelector(".rm-dateb")?.getBoundingClientRect();
    const line = sc.querySelector(".since")?.getBoundingClientRect();
    return !!pill && !!line && line.top < pill.bottom && line.bottom > pill.top;
  };
  return {
    scrolled(sc, end) {
      if (state.date?.finding) return;
      const label = end ? "" : dayAt(sc);
      // with no day above there is nothing to say, and a line it would cover is read first: the words stay while it fades
      state.date = label && !sinceUnder(sc) ? { label, shown: true } : { label: label || (state.date?.label ?? ""), shown: false };
      draw();
      if (state.date.shown) rest();
    },
    open() {
      const field = root.querySelector<HTMLInputElement>("#rm-day");
      if (!field || state.date?.finding) return;
      field.max = new Date(dayIn(now(), deviceZone()) * DAY_MS).toISOString().slice(0, 10);
      field.value = "";
      try {
        field.showPicker();
      } catch {
        field.focus(); // a browser that opens no calendar by itself: the date can be typed
      }
    },
  };
}
