// Scrolling from far: the picture on the screen moves the moment the wheel does, and settles when the real one arrives.
// The server says where the page is scrolled to before each picture that moved it. A page that scrolls a box of its own never says so, and is left alone after one try.
// Only up and down: a sideways swipe of a trackpad would shake a page that cannot move that way.

/** How long a picture may take to show a scroll before it is given up on. */
export const GIVE_UP_MS = 700;

import type { Clock } from "../clock.ts";

export interface ScrollAhead {
  /** The server says where the page is now; its picture follows. */
  at(y: number): void;
  /** A picture was drawn. */
  drawn(): void;
  /** The person scrolled down by this much of the page. */
  wheel(dy: number): void;
  /** Another page, or a press: nothing is guessed about what was on the way. */
  reset(): void;
  close(): void;
}

/** `move` is told how far down the page the picture on the screen should look beyond where it was taken; `most` is the furthest that may be. */
export function createScrollAhead(move: (ahead: number) => void, most: () => number, later: Clock["later"]): ScrollAhead {
  let shown = 0;
  let next: number | null = null;
  let want: number | null = null;
  /** Where the page was when the person began to scroll; null when they are not scrolling. */
  let from: number | null = null;
  /** Only a page seen to follow the wheel is moved ahead of its picture. */
  let trusted = false;
  let shownAhead = 0;
  /** Cancels the wait for a picture. */
  let timer: (() => void) | null = null;

  const tell = (): void => {
    const limit = most();
    const ahead = want === null ? 0 : Math.max(-limit, Math.min(limit, want - shown));
    if (ahead === shownAhead) return;
    shownAhead = ahead;
    move(ahead);
  };
  /** Drop what was guessed. Where the scroll began is kept when no picture has shown it yet, so one that comes late still counts. */
  const end = (waiting = false): void => {
    timer?.();
    timer = null;
    want = null;
    if (!waiting) from = null;
    tell();
  };
  const wait = (): void => {
    timer?.();
    timer = later(GIVE_UP_MS, () => {
      // not one picture moved: this is not the page scrolling
      const still = from !== null && shown === from;
      if (still) trusted = false;
      end(still);
    });
  };

  return {
    at(y) {
      next = y;
    },
    drawn() {
      if (next === null) return tell();
      shown = next;
      next = null;
      if (from !== null && shown !== from) {
        trusted = true;
        if (!timer) from = null;
      }
      if (want !== null && Math.abs(want - shown) < 2) end();
      else tell();
    },
    wheel(dy) {
      if (!dy) return;
      from ??= shown;
      if (trusted) want = Math.max(0, (want ?? shown) + dy);
      tell();
      // the time runs from the first notch while nothing has moved, so a box that scrolls by itself is not pulled at for as long as the wheel turns
      if (!timer || shown !== from) wait();
    },
    reset() {
      trusted = false;
      next = null;
      shown = 0;
      end();
    },
    close: () => end(),
  };
}
