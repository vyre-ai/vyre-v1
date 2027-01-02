// The room's rules as plain functions: what the head keeps as it narrows, where day markers go, how threads are grouped and filtered.
import { holdOf } from "./away.ts";
import type { Message, RoomHead, Thread, ThreadView } from "./queries.ts";
import { clockIn, dateIn, dayIn, dayWord } from "../../../../lib/zones.ts";

/**
 * One rule for what drops as the window narrows, in this order:
 * the trend line, the state word, the number, then the project's name shortens, then the thread's name truncates (always, by CSS).
 * Widths are the room's own width in px, not the screen's.
 */
export const HEAD_AT = { centre: 720, trend: 780, state: 660, number: 520, longName: 460 } as const;

export interface HeadFit {
  trend: boolean;
  state: boolean;
  number: boolean;
  /** false: show the project's short name */
  longName: boolean;
  /** wide: faces left, "Project / Thread" and progress truly centred, the shell's window controls right. Narrow: left-aligned after the notch. */
  centre: boolean;
}

export function headFit(width: number): HeadFit {
  return {
    trend: width >= HEAD_AT.trend,
    state: width >= HEAD_AT.state,
    number: width >= HEAD_AT.number,
    longName: width >= HEAD_AT.longName,
    centre: width >= HEAD_AT.centre,
  };
}

/** Under this width the lead's name leaves the composer and its face stays. */
export const COMPOSER_NAME_AT = 520;
export const composerShowsName = (width: number): boolean => width >= COMPOSER_NAME_AT;

export type Laid =
  /** `at` is the clock time said beside the day */
  | { kind: "day"; key: string; label: string; at?: string }
  | { kind: "since"; key: string }
  | { kind: "item"; key: string; msg: Message };

/** So long a silence, and the time is said again in the middle of the chat. */
export const GAP_MS = 60 * 60_000;

/** Items in order, a day marker before each day's first item and after a long silence, and "Since you were here" before the first new one (after its day marker). Open asks are not in the list: they sit above the composer. */
export function layout(view: Pick<ThreadView, "messages" | "since">): Laid[] {
  const out: Laid[] = [];
  let day: string | null = null;
  let last: number | undefined; // when the item above was said
  const firstNew = view.since ? view.messages.findIndex((m) => m.id === view.since) : -1;
  view.messages.forEach((m, i) => {
    if (m.k === "ask" && !m.answered) return;
    // the line of a fresh start belongs to no day: the day is said under it, by the first message there
    if (m.k === "note" && m.fresh) return void out.push({ kind: "item", key: m.id, msg: m });
    // a chat brought in from another tool is posted today, but its old words were not said today: no day over them. With a first request the day stands under them (old-words.ts)
    if (m.k === "old") {
      if (m.old.next) day = m.day;
      last = m.ts;
      return void out.push({ kind: "item", key: m.id, msg: m });
    }
    const quiet = m.ts !== undefined && last !== undefined && m.ts - last >= GAP_MS;
    if (m.day !== day || quiet) {
      day = m.day;
      out.push({ kind: "day", key: "day:" + m.id, label: m.day, ...(m.k === "m" || quiet ? { at: m.at } : {}) });
    }
    last = m.ts ?? last;
    if (i === firstNew && i > 0) out.push({ kind: "since", key: "since:" + m.id });
    out.push({ kind: "item", key: m.id, msg: m });
  });
  return out;
}

/** An answered request whose result is known is one quiet line where it was asked. */
export const settled = (messages: Message[], result: (task: string) => string | undefined, again: (task: string) => true | "away" | undefined = () => undefined): Message[] =>
  messages.map((m) => {
    const task = m.k === "ask" && !m.answered ? holdOf(m) : undefined;
    const text = task ? result(task) : undefined;
    const back = text ? again(task!) : undefined;
    return text ? { k: "line", id: m.id, day: m.day, at: m.at, ...(m.ts !== undefined ? { ts: m.ts } : {}), text, ...(back ? { again: back } : {}) } : m;
  });

/** The requests still waiting. `gone` is true for one that is decided, or not read yet (a decided one must not flash up with live buttons). */
export const openAsks = (messages: Message[], gone: (task: string) => boolean = () => false): Extract<Message, { k: "ask" }>[] =>
  messages.filter((m): m is Extract<Message, { k: "ask" }> => m.k === "ask" && !m.answered && !(holdOf(m) && gone(holdOf(m)!)));

/** The main chat when it matches: it is not one of the groups. */
export const mainOf = (threads: Thread[], filter: string): Thread | undefined => threads.find((t) => t.main && matches(t, filter));

export interface Groups {
  needs: Thread[];
  active: Thread[];
  done: Thread[];
}

export function matches(t: Thread, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [t.name, t.state, t.question ?? ""].some((x) => x.toLowerCase().includes(s));
}

export function groupThreads(threads: Thread[], filter: string): Groups {
  const f = threads.filter((t) => !t.main && !t.archived && matches(t, filter));
  return {
    needs: f.filter((t) => t.status === "needs"),
    active: f.filter((t) => t.status === "active"),
    done: f.filter((t) => t.status === "done"),
  };
}

/** The rows a person can reach with the arrow keys, top to bottom. "Done" counts only when it is unfolded. */
export function rowOrder(g: Groups, doneOpen: boolean): string[] {
  return [...g.needs, ...g.active, ...(doneOpen ? g.done : [])].map((t) => t.id);
}

/** Opening a project lands in the thread that needs you, else the last one you were in, else the first that is not done. */
export function pickInitial(threads: Thread[], last: string | null): string | null {
  const needs = threads.find((t) => t.status === "needs");
  if (needs) return needs.id;
  if (last && threads.some((t) => t.id === last)) return last;
  return (threads.find((t) => t.status !== "done") ?? threads[0])?.id ?? null;
}

/** Wrap an index into a list of n rows. */
export const step = (i: number, d: number, n: number): number => (n === 0 ? -1 : (((i + d) % n) + n) % n);

export function sparkPoints(v: number[], w: number, h: number): string {
  if (v.length < 2) return "";
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const sp = hi - lo || 1;
  return v.map((q, j) => `${(1 + (j / (v.length - 1)) * (w - 2)).toFixed(1)},${(2 + (1 - (q - lo) / sp) * (h - 4)).toFixed(1)}`).join(" ");
}

export const initial = (name: string): string => (name.trim()[0] ?? "?").toUpperCase();

/* ---- times written from the host's clock, for data that carries milliseconds ---- */

/** "now", "12 min", "3 h", then the day word in lower case ("yesterday", "thu"). */
export function ago(ts: number, now: number, zone: string): string {
  const m = Math.max(0, Math.round((now - ts) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return m + " min";
  if (m < 1440) return Math.round(m / 60) + " h";
  return dayWord(ts, now, zone).toLowerCase();
}

export function localizeThread(t: Thread, now: number, zone: string): Thread {
  if (t.movedTs === undefined && t.closedTs === undefined) return t;
  return {
    ...t,
    ...(t.movedTs !== undefined ? { moved: ago(t.movedTs, now, zone) } : {}),
    ...(t.closedTs !== undefined ? { state: "Done " + ago(t.closedTs, now, zone) } : {}),
  };
}

/** The day over a chat's messages: "Today", "Yesterday", else the date ("Tue 29 Dec"). */
export function dayLabel(ts: number, now: number, zone: string): string {
  const back = dayIn(now, zone) - dayIn(ts, zone);
  return back === 0 || back === 1 ? dayWord(ts, now, zone) : dateIn(ts, zone, now);
}

/** Items that carry `ts` get their day word and clock time from it. Others are left as they are. */
export const localizeMessages = (messages: Message[], now: number, zone: string): Message[] =>
  messages.map((m) => (m.ts === undefined ? m : { ...m, day: dayLabel(m.ts, now, zone), at: clockIn(m.ts, zone) }));

export function localizeView(v: ThreadView, now: number, zone: string): ThreadView {
  return v.messages.some((m) => m.ts !== undefined) ? { ...v, messages: localizeMessages(v.messages, now, zone) } : v;
}

/** The first message the person has not read: the `unread` newest of the thread's messages (open asks are not in the list). Nothing when none are unread or all are. */
export function firstUnread(messages: Message[], unread: number | undefined): string | undefined {
  if (!unread || unread <= 0) return undefined;
  const list = messages.filter((m) => !(m.k === "ask" && !m.answered));
  const i = list.length - unread;
  return i > 0 ? list[i]?.id : undefined;
}

/** The head when nothing live answers it: the project is named by what is known (GAPS.md), never by invented numbers. */
export const headFor = (project: string, th: Thread): RoomHead =>
  project.startsWith("c:")
    ? { project: { id: project, name: th.name, short: th.name }, faces: th.faces, thread: { id: th.id, name: th.name }, solo: true }
    : { project: { id: project, name: "Project", short: "Project" }, faces: th.faces, thread: { id: th.id, name: th.name } };

/** What a thread's view looks like to the eye: its messages (with open asks and answers) and what is being said, to tell a re-read that found something new from one that did not. */
export const viewSig = (v: ThreadView | null): string => (v ? v.messages.map((m) => m.id + (m.k === "ask" && m.answered ? "!" : "") + (m.k === "job" ? m.status : "") + (m.k === "line" ? (m.post?.back ? "~" : "") + (m.ran?.state ?? "") + JSON.stringify([m.text, m.wait]) : "") + (m.k === "m" ? (m.replies ? "+" + m.replies.count + (m.replies.waits ? "?" : "") : "") + JSON.stringify([m.text, m.edited, m.pinned, m.hearts]) : "")).join("|") + "#" + (v.live?.text ?? "") + (v.thread.hidingOff ? "#unhid" : "") : "");

/** The one agent a plain chat belongs to: the one that leads it, else the only one in it. With more and nobody leading: "". The chat wears its colour, on the computer and on the phone. */
export const soleLead = (faces: readonly string[], lead: string | undefined): string => (lead && faces.includes(lead) ? lead : faces.length === 1 ? faces[0]! : "");

/** The colleague in a chat that is just the two of you: no agent in it, and one person besides you. Else "". */
export function colleagueOf(faces: readonly string[], people: readonly string[] | undefined, me: string): string {
  const others = (people ?? []).filter((p) => p !== me);
  return faces.some((f) => f.startsWith("agt_")) || !me || others.length !== 1 ? "" : others[0]!;
}
