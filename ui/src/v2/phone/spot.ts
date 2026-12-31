// The message a chat was opened at (a search result), on the phone: read back to it, shown and marked for a moment.
import type { SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { createMarks } from "../room/mark.ts";
import type { Msg, Thread } from "./types.ts";

/** How long the found words stay marked. */
const MARK_MS = 4000;

interface Spot {
  thread: string;
  at: string;
  q: string;
  /** what was read back to, and what has slid out of the chat as read since */
  older: Msg[];
  last: Msg[];
  /** the old chat's shape when last drawn, so a partial or restored one is positioned again */
  lastOld: string;
  state: "wanted" | "seeking" | "ready" | "shown" | "done";
  /** where the next older page ends, once one was read; null when the beginning is here */
  before?: number | null;
}

export interface PhoneSpotDeps {
  el: HTMLElement;
  ctx: () => SurfaceCtx;
  render: () => void;
}

const idOf = (m: Msg): string => ("id" in m ? (m.id ?? "") : "");

/** Enough of the old chat's shape to know when it was replaced by a longer or shorter copy. */
const oldShape = (messages: Msg[]): string =>
  messages
    .flatMap((m) =>
      m.k === "old"
        ? [m.t.length + ":" + m.old.turns.map((t) => (t.id ?? "") + "/" + t.text.length + "/" + t.did.length).join(",")]
        : [],
    )
    .join("|");

export function createPhoneSpot(d: PhoneSpotDeps) {
  let spot: Spot | null = null;
  let off: (() => void) | undefined;
  const marks = createMarks(d.el.ownerDocument.defaultView as Window & typeof globalThis);
  const drop = (): void => {
    off?.();
    marks.unspot();
    spot = null;
  };

  async function seek(s: Spot, before: number | undefined, now: Msg[]): Promise<void> {
    s.state = "seeking";
    const holds = (): boolean => s.at.startsWith("old:") || [...s.older, ...now].some((m) => idOf(m) === s.at);
    while (spot === s && before !== undefined && !holds()) {
      // older messages that can not be read leave the chat as it was, at its end
      const page = await (d.ctx().data.get("phone.older", { thread: s.thread, before }) as Promise<{ messages: Msg[]; before: number | null }>).catch(() => null);
      if (!page) break;
      s.older = [...page.messages, ...s.older];
      before = page.before ?? undefined;
      s.before = page.before;
    }
    if (spot !== s) return;
    if (!holds()) return void (spot = null);
    s.state = "ready";
    d.render();
  }

  let paging = false;
  return {
    /** "Show earlier messages": one page more in front of what is on screen. `read` is the chat as last read. */
    async earlier(read: Thread): Promise<void> {
      const id = read.thread.id;
      if (spot?.thread !== id) {
        drop();
        spot = { thread: id, at: "", q: "", older: [], last: read.messages, lastOld: "", state: "done" };
      }
      const s = spot;
      const from = s.before !== undefined ? (s.before ?? undefined) : read.older;
      if (from === undefined || paging) return;
      paging = true;
      const page = await (d.ctx().data.get("phone.older", { thread: id, before: from }) as Promise<{ messages: Msg[]; before: number | null }>).catch(() => null);
      paging = false;
      // another chat by now, or no answer: the button stays for another press
      if (spot !== s || !page) return;
      s.older = [...page.messages, ...s.older];
      s.before = page.before;
      // what is on screen stays where it is while the older messages come in above it
      const was = d.el.querySelector(".at.thr");
      const left = was ? was.scrollHeight - was.scrollTop : 0;
      d.render();
      const now = d.el.querySelector(".at.thr");
      if (now && was) now.scrollTop = now.scrollHeight - left;
    },
    /** The words sit in an old chat, which draws as one section: open all of it so nothing is folded away. */
    oldOpen(): boolean {
      return !!spot?.at.startsWith("old:");
    },
    /** A spot in an old chat still placing its message keeps the chat from following its end, so restoring the old chat does not jump to the bottom. */
    holding(thread: string): boolean {
      return !!spot && spot.thread === thread && spot.at.startsWith("old:") && spot.state !== "done";
    },
    /** Something was opened from here. */
    from(t: SurfaceTarget): void {
      drop();
      if (t.kind === "chat" && t.id && t.at) spot = { thread: t.id, at: t.at, q: t.find ?? "", older: [], last: [], lastOld: "", state: "wanted" };
    },
    /** The chat as it is to be drawn: what was read, with what was read back to in front. */
    whole(read: Thread): Thread {
      const s = spot;
      if (!s || s.thread !== read.thread.id) return read;
      const first = read.messages.findIndex((m) => idOf(m));
      const was = s.last.findIndex((m) => first >= 0 && idOf(m) === idOf(read.messages[first]!));
      if (was > first) s.older = [...s.older, ...s.last.slice(0, was - first)];
      const shape = oldShape(read.messages);
      if (s.state === "shown" && s.at.startsWith("old:") && shape !== s.lastOld) {
        off?.();
        off = undefined;
        s.state = "ready";
      }
      s.lastOld = shape;
      s.last = read.messages;
      if (s.state === "wanted") void seek(s, read.older, read.messages);
      const here = new Set(read.messages.map(idOf));
      const older = s.older.filter((m) => !idOf(m) || !here.has(idOf(m)));
      const whole = older.length ? { ...read, messages: [...older, ...read.messages] } : read;
      if (s.before === undefined) return whole;
      const { older: _newest, ...rest } = whole;
      return s.before === null ? rest : { ...rest, older: s.before };
    },
    /** The screen was drawn: bring the found message into view and mark it. `thread` is the chat on screen, "" for none. */
    drawn(thread: string): void {
      const s = spot;
      if (!s) return;
      if (s.thread !== thread) return s.state === "wanted" ? undefined : drop();
      if (s.state !== "ready" && s.state !== "shown") return;
      const message = d.el.querySelector<HTMLElement>(s.at.startsWith("old:") ? `.ms-old [data-old-mk="${CSS.escape(s.at.slice(4))}"]` : `[data-mk="${CSS.escape(s.at)}"]`);
      if (!message) return;
      const range = marks.spot(message, s.q);
      if (s.state === "shown") return;
      s.state = "shown";
      const scroll = d.el.querySelector<HTMLElement>(".scr, .at");
      if (scroll) scroll.scrollTop += (range ?? message).getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientHeight / 3;
      off = d.ctx().later(MARK_MS, () => {
        s.state = "done";
        marks.unspot();
      });
    },
  };
}
