// What the room does to data before it draws it: times written from the host clock, a thread's view given its own row (name, faces) from the thread list, and "Since you were here" found once per visit.
import { deviceZone } from "../../../../lib/zones.ts";
import { colleagueOf, firstUnread, localizeThread, localizeView } from "./model.ts";
import type { Thread, ThreadView } from "./queries.ts";

export function createTidy(state: { me: string; threads: Thread[]; people: Map<string, { name: string }>; project?: { name: string } | null }, now: () => number): { threads(raw: unknown): Thread[]; view(raw: unknown): ThreadView | null; resetSince(): void } {
  const zone = deviceZone();
  /** Where "Since you were here" goes: the first of the thread's unread messages, found once when the thread opens and kept while it is open. */
  let sinceFor: { thread: string; id: string | undefined } | null = null;
  return {
    // a chat with no title is named by its agent or the one colleague in it, else "New chat": never by an id
    threads: (raw) => (Array.isArray(raw) ? (raw as Thread[]).map((t) => localizeThread({ ...t, name: t.name || state.people.get(t.faces[0] ?? colleagueOf(t.faces, t.people, state.me))?.name || "New chat" }, now(), zone)) : []),
    view(raw) {
      if (!raw) return null;
      const v = localizeView(raw as ThreadView, now(), zone);
      const row = state.threads.find((t) => t.id === v.thread.id);
      // what only the chat itself knows stays when a list row stands in: the row is made without asking the chat
      const own = { ...(v.thread.oldChat && !row?.oldChat ? { oldChat: v.thread.oldChat } : {}), ...(v.thread.hidingOff ? { hidingOff: true as const } : {}) };
      const thread = row ? (Object.keys(own).length ? { ...row, ...own } : row) : (v.thread.name ? v.thread : { ...v.thread, name: state.project?.name || "Thread" });
      if (!sinceFor || sinceFor.thread !== thread.id) sinceFor = { thread: thread.id, id: v.since ?? firstUnread(v.messages, row?.unread) };
      const { since: _drop, ...rest } = v;
      return { ...rest, thread, ...(sinceFor.id ? { since: sinceFor.id } : {}) };
    },
    resetSince() {
      sinceFor = null;
    },
  };
}
