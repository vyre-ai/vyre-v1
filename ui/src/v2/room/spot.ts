// The message a chat was opened at (a search result): read back to it, held while it is marked, then let go.
import type { RoomState } from "./view.ts";

export interface Spot {
  /** the message */
  at: string;
  /** the words that found it */
  q: string;
  /** the chat it is being looked for in, once that is known */
  thread?: string;
  /** it is in the chat as drawn */
  ready: boolean;
}

/** How long the found words stay marked. */
const MARK_MS = 4000;

export interface SpotDeps {
  state: RoomState;
  /** Reads back until the chat holds the message; false when it has none such. */
  reach(id: string, dropped: () => boolean): Promise<boolean>;
  later(ms: number, fn: () => void): () => void;
  repaint(): void;
}

export function createSpot(d: SpotDeps) {
  const { state } = d;
  let off: (() => void) | undefined;
  const drop = (): void => {
    off?.();
    state.spot = null;
  };

  async function seek(): Promise<void> {
    const spot = state.spot;
    const thread = state.view?.thread.id;
    // not while the chat is still opening: what stands there may be what this device saved
    if (!spot || spot.thread || !thread || state.opening) return;
    spot.thread = thread;
    // an old chat is one message on screen until it is read: the words hold its place, and it is already drawn
    const found = spot.at.startsWith("old:")
      ? true
      : await d.reach(spot.at, () => state.spot !== spot).catch(() => false);
    if (state.spot !== spot) return;
    if (!found) state.spot = null;
    else {
      spot.ready = true;
      off = d.later(MARK_MS, () => {
        if (state.spot !== spot) return;
        state.spot = null;
        d.repaint();
      });
    }
    d.repaint();
  }

  return {
    want(at: string, q: string): void {
      drop();
      state.spot = { at, q, ready: false };
      void seek();
    },
    /** The chat was read. */
    read: (): void => void seek(),
    /** Another chat is shown in this window. */
    leave(thread: string): void {
      if (state.spot?.thread && state.spot.thread !== thread) drop();
    },
  };
}
