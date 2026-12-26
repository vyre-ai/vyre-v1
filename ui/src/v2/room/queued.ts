// A message sent while an agent works waits for its next step. It says so, and can be sent now (the running turn is cut) or taken back to edit.
import type { SurfaceCtx } from "../surface.ts";
import type { Message } from "./queries.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

/** Waiting: sent from here while the agent worked, the turn still runs, and no reply has come after it. */
export function waiting(s: RoomState): Extract<Message, { k: "m" }>[] {
  const v = s.view;
  if (!v || !s.queued || !(v.live ?? s.live)) return [];
  const out: Extract<Message, { k: "m" }>[] = [];
  for (let i = v.messages.length - 1; i >= 0; i--) {
    const m = v.messages[i];
    if (m?.k !== "m") continue;
    if (m.by !== s.me) break;
    if (s.queued.has(m.id)) out.unshift(m);
  }
  return out;
}

export function queuedView(s: RoomState, id: string, who: string): VNode | null {
  if (s.guest || !waiting(s).some((m) => m.id === id)) return null;
  const press = (act: string, label: string, title: string): VNode => h("button", { cls: "undo", act, data: { id }, attrs: { type: "button", title } }, label);
  return h("div", { cls: "rm-waits", attrs: { role: "status" } }, h("span", null, who + " reads this next"), press("queued-now", "Now", "Stop what is running and send this now"), press("queued-edit", "Edit", "Take it back and change it"));
}

export interface QueuedDeps {
  ctx(): SurfaceCtx;
  state: RoomState;
  reread(thread: string): Promise<void>;
  /** the words go back into that chat's box, before what was typed since */
  back(thread: string, text: string): void;
  repaint(): void;
}

export function createQueued(d: QueuedDeps) {
  const { state } = d;
  const find = (id: string) => waiting(state).find((m) => m.id === id);
  return {
    sent(id: string | undefined): void {
      if (id) (state.queued ??= new Set()).add(id);
    },
    /** The message an empty Enter sends now: the last one waiting. */
    last: (): string | null => waiting(state).at(-1)?.id ?? null,
    async now(id: string): Promise<void> {
      const thread = state.view?.thread.id;
      if (!thread || !find(id)) return;
      // gone from the list before the wait: a second press finds nothing
      state.queued?.delete(id);
      try {
        await d.ctx().data.act("room.now", { thread, message: id });
      } catch (e) {
        state.queued?.add(id);
        throw e;
      }
      await d.reread(thread);
    },
    async edit(id: string): Promise<void> {
      const thread = state.view?.thread.id;
      const m = find(id);
      if (!thread || !m) return;
      state.queued?.delete(id);
      let out: { dropped?: boolean } | null;
      try {
        out = (await d.ctx().data.act("room.unqueue", { thread, message: id })) as { dropped?: boolean } | null;
      } catch (e) {
        // nothing is known to have changed: Now and Edit come back
        state.queued?.add(id);
        throw e;
      }
      if (!out?.dropped) {
        state.notice = "Too late to change it: it has already been read.";
        return d.repaint();
      }
      // out of the queue is not out of the chat: without this the old words stay beside the changed ones
      const gone = await d.ctx().data.act("room.unsay", { thread, message: id }).then(() => true, () => false);
      // before anything that can fail: they may be nowhere else now
      d.back(thread, m.text);
      // the words are being written again: a reply line still pointing at the old message would block the send
      if (state.msg?.quote?.id === id) delete state.msg.quote;
      if (gone) await d.reread(thread);
      // said only under the chat it is about
      else if (state.view?.thread.id === thread) state.notice = "Your words are back in the box. The old message is still in the chat, and will not be answered.";
      d.repaint();
    },
  };
}
