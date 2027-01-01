// Chapters of a long chat: small marks at the right edge, named on pointing, that go to where each part began. The server works them out (chat.chapters); 40 messages or fewer have none.
import { addOlder, withOlder } from "./find.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { Message, ThreadView } from "./queries.ts";
import type { RoomState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";

export const CHAPTER_MIN = 40;

interface Chapter {
  startMsg: string;
  title: string;
  summary: string;
  current: boolean;
}

export interface Chapters {
  thread: string;
  list: Chapter[];
  /** where reading further back goes on */
  before: number | null;
}

export interface ChapterDeps {
  state: RoomState;
  data(): Pick<SurfaceCtx["data"], "get">;
  repaint(): void;
}

export function createChapters(d: ChapterDeps) {
  const { state, repaint } = d;
  return {
    /** Read for an opened chat; the chat never waits for it and reads fine without. */
    async read(view: ThreadView): Promise<void> {
      if (view.older === undefined && view.messages.length <= CHAPTER_MIN) return;
      const thread = view.thread.id;
      const got = (await d.data().get("room.chapters", { thread }).catch(() => null)) as { chapters?: Chapter[] } | null;
      if (!got?.chapters?.length || state.view?.thread.id !== thread) return;
      state.chapters = { thread, list: got.chapters, before: view.older ?? null };
      repaint();
    },
    async jump(start: string): Promise<void> {
      const c = state.chapters;
      if (!c) return;
      const all = (): Message[] => withOlder(state.back, state.view?.messages ?? []);
      try {
        while (c.before !== null && !all().some((m) => m.id === start)) {
          const got = (await d.data().get("room.older", { thread: c.thread, before: c.before })) as { messages: Message[]; before: number | null };
          // another chat by now
          if (state.chapters !== c) return;
          addOlder(state, c.thread, got.messages, got.before);
          c.before = got.before;
        }
      } catch {
        state.notice = "Older messages could not be read.";
        return repaint();
      }
      const list = all();
      const at = list.findIndex((m) => m.id === start);
      // the first of these that is drawn is scrolled to
      if (at >= 0) state.jump = list.slice(at, at + 5).map((m) => m.id);
      repaint();
    },
  };
}

export function chapterMarks(s: RoomState): VNode | null {
  const c = s.chapters;
  if (!c || c.thread !== s.view?.thread.id) return null;
  return h(
    "nav",
    { cls: "rm-chaps", attrs: { "aria-label": "Chapters" } },
    c.list.map((x) => h("button", { cls: "rm-chap" + (x.current ? " on" : ""), act: "chapter", data: { id: x.startMsg }, attrs: { type: "button", "aria-label": x.title, title: x.summary ? x.title + "\n" + x.summary : x.title, ...(x.current ? { "aria-current": "true" } : {}) } })),
  );
}
