// A message sent while an agent works waits for its next step. It says so, and can be sent now (what runs goes on in the background) or taken back to edit.
import type { SurfaceCtx } from "../surface.ts";
import type { Message, Moved, ThreadView } from "./queries.ts";
import { rowsOf } from "./turns.ts";
import type { RoomState } from "./view.ts";
import { firstName } from "./view.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

type Said = Extract<Message, { k: "m" }>;
/** A message sent while agents worked: who was at work then, and who was stopped since (it reads the message at once). */
export interface Waits { at: readonly string[]; stopped: readonly string[] }

/** Who works in the open chat now. */
export const atWork = (s: RoomState): string[] => rowsOf(s.view?.live ?? s.live).map((r) => r.by);

/** Waiting: sent from here while an agent worked, and one it is meant for has not read it. */
export function waiting(s: RoomState): Said[] {
  const v = s.view;
  if (!v || !s.queued?.size || !(v.live ?? s.live)) return [];
  return v.messages.filter((m): m is Said => m.k === "m" && m.by === s.me && readers(s, m).length > 0);
}

/** Who still has to read a waiting message: the agents it names, else the chat's own agent, else the one at work. One that was free started at once; one with an answer below it has read it. */
export function readers(s: RoomState, m: Said): string[] {
  const w = s.queued?.get(m.id);
  if (!w) return [];
  const named = (m.calls ?? []).filter((id) => s.people.get(id)?.agent !== false);
  const lead = s.composer?.lead;
  const meant = (named.length ? named : lead ? [lead] : w.at.slice(0, 1)).filter((id) => w.at.includes(id));
  const all = s.view?.messages ?? [];
  const below = all.slice(all.findIndex((x) => x.id === m.id) + 1);
  return meant.filter((id) => !w.stopped.includes(id) && !below.some((x) => x.k === "m" && x.by === id));
}

export function queuedView(s: RoomState, id: string, who: readonly string[]): VNode | null {
  if (s.guest || !waiting(s).some((m) => m.id === id)) return null;
  const press = (act: string, label: string, title: string): VNode => h("button", { cls: "undo", act, data: { id }, attrs: { type: "button", title } }, label);
  return h("div", { cls: "rm-waits", attrs: { role: "status" } }, h("span", null, who.join(" and ") + (who.length > 1 ? " read this next" : " reads this next")), press("queued-now", "Send now", "Read at once. What is running goes on in the background (Ctrl+Enter)"), press("queued-edit", "Edit", "Take it back and change it (Up)"));
}

const AGAIN_MS = 1500;
export const GOES_ON = "What was running goes on in the background.";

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
  // messages whose place in the waiting list is known: from here, or asked for once
  const known = new Set<string>();
  const find = (id: string) => waiting(state).find((m) => m.id === id);
  return {
    /** Sent before a reload, or on another device: the server knows which still wait. `late`: a message may reach the screen before it is in the list, so what is missing is asked for once more. */
    async fill(late = false): Promise<void> {
      const v = state.view;
      const at = atWork(state);
      if (!v || state.guest || !at.length) return;
      const ids = v.messages.flatMap((m) => (m.k === "m" && m.by === state.me && !known.has(m.id) ? [m.id] : []));
      if (!ids.length) return;
      for (const id of ids) known.add(id);
      const thread = v.thread.id;
      const waits = (await d.ctx().data.get("room.waits", { thread }).catch(() => null)) as string[] | null;
      const last = ids.at(-1)!;
      for (const id of ids) if (waits?.includes(id)) (state.queued ??= new Map()).set(id, { at, stopped: [] });
      if (state.view?.thread.id !== thread) return;
      if (!late && !waits?.includes(last)) {
        d.ctx().later(AGAIN_MS, () => {
          known.delete(last);
          void this.fill(true);
        });
      }
      if (waits?.length) d.repaint();
    },
    sent(id: string | undefined, at: readonly string[]): void {
      if (id) known.add(id);
      if (id && at.length) (state.queued ??= new Map()).set(id, { at, stopped: [] });
    },
    /** After a Stop, of one agent or of all: who was stopped goes on with what waited for it. */
    stopped(v: ThreadView, agent?: string): void {
      for (const m of v.messages) {
        const w = state.queued?.get(m.id);
        if (w) state.queued?.set(m.id, { ...w, stopped: agent ? [...w.stopped, agent] : w.at });
      }
      d.repaint();
    },
    /** The message an empty Enter sends now: the last one waiting. */
    last: (): string | null => waiting(state).at(-1)?.id ?? null,
    async now(id: string): Promise<void> {
      const thread = state.view?.thread.id;
      if (!thread || !find(id)) return;
      const was = state.queued?.get(id);
      const who = readers(state, find(id)!).map((a) => firstName(state, a));
      let out: Moved;
      // gone from the list before the wait: a second press finds nothing
      state.queued?.delete(id);
      try {
        out = (await d.ctx().data.act("room.now", { thread, message: id })) as Moved;
      } catch (e) {
        if (was) state.queued?.set(id, was);
        throw e;
      }
      if (state.view?.thread.id === thread && out.how !== "nothing") state.notice = out.how === "moved" ? GOES_ON : `${who.join(" and ")} broke off to answer this first.`;
      await d.reread(thread);
    },
    async edit(id: string): Promise<void> {
      const thread = state.view?.thread.id;
      const m = find(id);
      if (!thread || !m) return;
      const was = state.queued?.get(id);
      state.queued?.delete(id);
      let out: { dropped?: boolean } | null;
      try {
        out = (await d.ctx().data.act("room.unqueue", { thread, message: id })) as { dropped?: boolean } | null;
      } catch (e) {
        // nothing is known to have changed: Send now and Edit come back
        if (was) state.queued?.set(id, was);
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
