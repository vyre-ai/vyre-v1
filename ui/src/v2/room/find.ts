// Find in this chat (Cmd F): the bar's state, and reading the whole chat so that older words are found too.
import type { Message } from "./queries.ts";
import type { RoomState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";

export interface Find {
  /** the chat it was opened on */
  thread: string;
  q: string;
  /** which match is shown, counted from the newest (0); it goes round */
  at: number;
  /** the shown match itself (message and place in it): a new message does not move it */
  on?: string | undefined;
  loading: boolean;
  failed: boolean;
}

/** What was said before the newest messages the room reads anyway. It outlives the bar, so what was found stays readable. */
export interface Back {
  thread: string;
  older: Message[];
  /** where the next page further back ends; null when the beginning is here */
  before?: number | null;
}

export interface FindDeps {
  state: RoomState;
  data(): Pick<SurfaceCtx["data"], "get">;
  later: SurfaceCtx["later"];
  repaint(): void;
}

/** While the chat keeps changing, how long until the older messages are read once more. */
const AGAIN_MS = 3000;

/** Reads every page before `from` into what is held, for as long as it is still wanted: an export is the whole chat. */
export async function readAll(d: Omit<FindDeps, "later">, thread: string, from: number, wanted: () => boolean): Promise<void> {
  let before: number | null = from;
  while (before !== null) {
    const got = (await d.data().get("room.older", { thread, before })) as { messages: Message[]; before: number | null };
    if (!wanted()) return;
    addOlder(d.state, thread, got.messages, got.before);
    before = got.before;
    d.repaint();
  }
}

export function createFind(d: FindDeps) {
  const { state, repaint } = d;
  let reading = false;
  let paging = false;
  /** the chat changed since the older messages were last read; holds the number to read before */
  let stale: { from: number | null } | null = null;

  /** An older message can be deleted or reworded, which the newest messages do not show: what is held is read again and replaced. */
  async function refresh(from: number | null): Promise<void> {
    const back = state.back;
    if (!back || back.thread !== state.view?.thread.id) return;
    stale = { from };
    if (reading) return;
    reading = true;
    let before = from;
    stale = null;
    let older: Message[] = [];
    let lost = false;
    // as far back as is held, no further: the beginning comes when it is asked for
    const till = back.before ?? null;
    while (before !== null && !lost && (till === null || before > till)) {
      const ask = d.data().get("room.older", { thread: back.thread, before }) as Promise<{ messages: Message[]; before: number | null }>;
      // no answer says nothing about the messages: they are read again at the next change
      const got = await ask.catch(() => null);
      if (!got) {
        lost = true;
        continue;
      }
      older = [...got.messages, ...older];
      before = got.before;
    }
    if (!lost && state.back?.thread === back.thread) {
      state.back = { thread: back.thread, older, before };
      repaint();
    }
    d.later(AGAIN_MS, () => {
      reading = false;
      const next = stale as { from: number | null } | null;
      if (next) void refresh(next.from);
    });
  }

  /** Reads the chat from before `from` towards its start, until it is dropped or there is enough. */
  async function readBack(thread: string, from: number, dropped: () => boolean, enough: () => boolean = () => false): Promise<void> {
    let before: number | null = from;
    while (before !== null && !enough()) {
      const got = (await d.data().get("room.older", { thread, before })) as { messages: Message[]; before: number | null };
      // closed, or another chat by now
      if (dropped()) return;
      const older = state.back?.older ?? [];
      const have = new Set(older.map((m) => m.id));
      const held = state.back?.before;
      before = got.before;
      state.back = { thread, older: [...got.messages.filter((m) => !have.has(m.id)), ...older], before: held === null || (held !== undefined && before !== null && held < before) ? held : before };
      repaint();
    }
    d.later(AGAIN_MS, () => {
      reading = false;
      const next = stale as { from: number | null } | null;
      if (next) void refresh(next.from);
    });
  }

  return {
    refresh,
    /** "Show earlier messages": one page more of what was said before what is here. */
    async earlier(): Promise<void> {
      const v = state.view;
      const from = v ? beforeOf(state.back, v) : null;
      if (!v || from === null || paging) return;
      const thread = v.thread.id;
      paging = true;
      // held from before the wait: messages that slide out of the newest ones meanwhile are kept
      if (state.back?.thread !== thread) state.back = { thread, older: [] };
      try {
        const got = (await d.data().get("room.older", { thread, before: from })) as { messages: Message[]; before: number | null };
        if (state.back?.thread !== thread) return;
        const have = new Set(state.back.older.map((m) => m.id));
        state.back = { thread, older: [...got.messages.filter((m) => !have.has(m.id)), ...state.back.older], before: got.before };
      } catch {
        state.notice = "Older messages could not be read";
      } finally {
        paging = false;
      }
      repaint();
    },
    /** Reads back until the chat holds the message; false when it has none such. */
    async reach(id: string, dropped: () => boolean): Promise<boolean> {
      const v = state.view;
      if (!v) return false;
      const held = (): boolean => withOlder(state.back, state.view?.messages ?? []).some((m) => "id" in m && m.id === id);
      if (v.older !== undefined) await readBack(v.thread.id, v.older, () => dropped() || state.view?.thread.id !== v.thread.id, held);
      return held();
    },
    async open(): Promise<void> {
      const v = state.view;
      if (!v || state.find) return;
      const find: Find = { thread: v.thread.id, q: "", at: 0, loading: v.older !== undefined, failed: false };
      state.find = find;
      repaint();
      if (v.older === undefined) return;
      try {
        await readBack(find.thread, v.older, () => state.find !== find);
      } catch {
        // said on the bar: what is loaded can still be searched
        find.failed = true;
      }
      find.loading = false;
      if (state.find === find) repaint();
    },
    close(): void {
      state.find = null;
      repaint();
    },
    step(by: number): void {
      if (!state.find) return;
      state.find.at += by;
      state.find.on = undefined;
      repaint();
    },
    type(q: string): void {
      if (!state.find) return;
      state.find.q = q;
      state.find.at = 0;
      state.find.on = undefined;
    },
    /** A newer read of the chat drops its oldest messages as new ones come: once the older ones were read, none is let go. */
    keep(before: Message[], after: Message[]): void {
      const back = state.back;
      if (!back || back.thread !== state.view?.thread.id) return;
      const have = new Set([...back.older, ...after].map((m) => m.id));
      back.older = [...back.older, ...before.filter((m) => !have.has(m.id))];
    },
  };
}

/** A page read further back, put before what is already held. */
export function addOlder(state: RoomState, thread: string, page: Message[], before?: number | null): void {
  const back = state.back?.thread === thread ? state.back : null;
  const older = back?.older ?? [];
  const have = new Set(older.map((m) => m.id));
  const held = back?.before;
  // the further back of the two: a page near the newest does not undo a read that went deeper
  const deeper = before === undefined || held === null || (held !== undefined && before !== null && held < before) ? held : before;
  state.back = { thread, older: [...page.filter((m) => !have.has(m.id)), ...older], ...(deeper === undefined ? {} : { before: deeper }) };
}

/** Everything to draw: the older messages that were read for finding, then the newest. */
export function withOlder(back: Back | null | undefined, messages: Message[]): Message[] {
  if (!back?.older.length) return messages;
  const have = new Set(messages.map((m) => m.id));
  return [...back.older.filter((m) => !have.has(m.id)), ...messages];
}

/** Where the page before everything here ends; null when there is nothing older. */
export function beforeOf(back: Back | null | undefined, v: { thread: { id: string }; older?: number }): number | null {
  return back?.thread === v.thread.id && back.before !== undefined ? back.before : (v.older ?? null);
}
