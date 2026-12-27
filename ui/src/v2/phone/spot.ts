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
  state: "wanted" | "seeking" | "ready" | "shown" | "done";
}

export interface PhoneSpotDeps {
  el: HTMLElement;
  ctx: () => SurfaceCtx;
  render: () => void;
}

const idOf = (m: Msg): string => ("id" in m ? (m.id ?? "") : "");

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
    const holds = (): boolean => [...s.older, ...now].some((m) => idOf(m) === s.at);
    while (spot === s && before !== undefined && !holds()) {
      // older messages that can not be read leave the chat as it was, at its end
      const page = await (d.ctx().data.get("phone.older", { thread: s.thread, before }) as Promise<{ messages: Msg[]; before: number | null }>).catch(() => null);
      if (!page) break;
      s.older = [...page.messages, ...s.older];
      before = page.before ?? undefined;
    }
    if (spot !== s) return;
    if (!holds()) return void (spot = null);
    s.state = "ready";
    d.render();
  }

  return {
    /** Something was opened from here. */
    from(t: SurfaceTarget): void {
      drop();
      if (t.kind === "chat" && t.id && t.at) spot = { thread: t.id, at: t.at, q: t.find ?? "", older: [], last: [], state: "wanted" };
    },
    /** The chat as it is to be drawn: what was read, with what was read back to in front. */
    whole(read: Thread): Thread {
      const s = spot;
      if (!s || s.thread !== read.thread.id) return read;
      const first = read.messages.findIndex((m) => idOf(m));
      const was = s.last.findIndex((m) => first >= 0 && idOf(m) === idOf(read.messages[first]!));
      if (was > first) s.older = [...s.older, ...s.last.slice(0, was - first)];
      s.last = read.messages;
      if (s.state === "wanted") void seek(s, read.older, read.messages);
      const here = new Set(read.messages.map(idOf));
      const older = s.older.filter((m) => !idOf(m) || !here.has(idOf(m)));
      return older.length ? { ...read, messages: [...older, ...read.messages] } : read;
    },
    /** The screen was drawn: bring the found message into view and mark it. `thread` is the chat on screen, "" for none. */
    drawn(thread: string): void {
      const s = spot;
      if (!s) return;
      if (s.thread !== thread) return s.state === "wanted" ? undefined : drop();
      if (s.state !== "ready" && s.state !== "shown") return;
      const message = d.el.querySelector<HTMLElement>(`[data-mk="${CSS.escape(s.at)}"]`);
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
