// Send now and Move to background from the box: the keys, and what one press does. Ctrl+Enter (Cmd+Enter) sends now, Ctrl+B moves; Ctrl+X then Ctrl+S or Ctrl+B do the same, for hands that know the terminal.
import type { SurfaceCtx } from "../surface.ts";
import type { Moved, Running } from "./queries.ts";
import type { createQueued } from "./queued.ts";
import { atWork, GOES_ON } from "./queued.ts";
import type { RoomState } from "./view.ts";

/** How long the second key of the pair may take. Any other key ends the wait and does what it always does. */
export const PAIR_MS = 1500;
export const NOTHING_RUNS = "Nothing is running that can move to the background.";

/** `picked`: some of the words in the box are selected, so Ctrl+X is a cut */
export interface PressMods { shift?: boolean; composing?: boolean; repeat?: boolean; ctrl?: boolean; meta?: boolean; alt?: boolean; picked?: boolean }

export interface SendNowDeps {
  ctx(): SurfaceCtx;
  state: RoomState;
  queued: Pick<ReturnType<typeof createQueued>, "last" | "now">;
  /** sends what is in the box, as Enter does */
  send(): Promise<void>;
  press(name: "send-now" | "queued-move"): void;
  repaint(): void;
}

export function createSendNow(d: SendNowDeps) {
  const { state } = d;
  let pairAt: number | null = null;
  /** what runs in the background now, so its line with Stop is there at once */
  const reread = async (thread: string): Promise<void> => {
    const all = (await d.ctx().data.get("room.running", { thread }).catch(() => null)) as Running[] | null;
    if (state.view?.thread.id !== thread) return;
    if (all) state.running = all;
    d.repaint();
  };
  return {
    reread,
    /** The words in the box go first, then the last waiting message is read at once. With nobody at work it is a plain send. */
    async now(): Promise<void> {
      const thread = state.view?.thread.id;
      const before = d.queued.last();
      const words = state.draft.trim() !== "" || !!(thread && state.files[thread]?.length);
      // an empty box: send() itself sends what waits
      await d.send();
      if (!words || state.view?.thread.id !== thread) return;
      const id = d.queued.last();
      if (id && id !== before) await d.queued.now(id);
      await reread(thread ?? "");
    },
    async move(agent?: string): Promise<void> {
      const thread = state.view?.thread.id;
      if (!thread) return;
      const out = (await d.ctx().data.act("room.background", { thread, ...(agent ? { agent } : {}) })) as Moved;
      if (state.view?.thread.id !== thread) return;
      state.notice = out.how === "moved" ? GOES_ON : NOTHING_RUNS;
      await reread(thread);
    },
    key(scope: string, key: string, mods: PressMods = {}): boolean {
      if (scope !== "field" || state.guest || mods.composing || ["Control", "Meta", "Shift", "Alt"].includes(key)) return false;
      const second = pairAt !== null && d.ctx().now() - pairAt < PAIR_MS;
      pairAt = null;
      const press = (name: "send-now" | "queued-move"): true => {
        // a key held too long is one press
        if (!mods.repeat) d.press(name);
        return true;
      };
      if (mods.shift || mods.alt) return false;
      if (key === "Enter" && (mods.ctrl || mods.meta)) return press("send-now");
      if (!mods.ctrl || mods.meta) return false;
      const k = key.toLowerCase();
      if (k === "x" && !mods.picked) {
        pairAt = d.ctx().now();
        return true;
      }
      if (k === "s" && second) return press("send-now");
      if (k === "b" && (second || atWork(state).length)) return press("queued-move");
      return false;
    },
  };
}
