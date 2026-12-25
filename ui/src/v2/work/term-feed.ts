// The client's half of terminal.stream (rc.44): the screen built from the numbered messages the Space sends (modules/terminal/watch.ts). A `screen` replaces everything, a `diff` changes the screen it was made
// against (its `base` is the number the viewer must have), `ok` says the viewer is current. A diff that does not follow the number the viewer has is never applied: the viewer asks for the whole screen and waits.
import type { StreamHandle, SurfaceData } from "../surface.ts";
import type { TermView } from "./queries.ts";

/** A terminal's screen as the Space sends it, colour codes included. */
export interface Capture {
  text: string;
  cols: number;
  rows: number;
  cursor: { x: number; y: number } | null;
  history: number;
  hidden: boolean;
}

export interface Feed {
  /** The number of the last change applied; none before the first screen. */
  rev: number | undefined;
  lines: string[];
  meta: Pick<Capture, "cols" | "rows" | "cursor" | "history" | "hidden"> | null;
}
export const EMPTY_FEED: Feed = { rev: undefined, lines: [], meta: null };

type Meta = Pick<Capture, "cols" | "rows" | "cursor" | "history" | "hidden">;
export type FeedMessage =
  | ({ t: "screen"; rev: number; text: string } & Meta)
  | ({ t: "diff"; rev: number; base: number; top: number; at: number; drop: number; ins: string[] } & Meta)
  | { t: "ok"; rev: number }
  | { t: "pong"; seq?: number }
  | { t: "refused"; reason?: string };

export interface Applied {
  feed: Feed;
  /** The screen to draw, when this message changed it. */
  capture?: Capture;
  /** The viewer fell behind (a diff that does not follow what it has): ask for the whole screen. */
  resync?: boolean;
  /** The Space refused the view. */
  refused?: string;
}

const capture = (f: Feed): Capture => ({ text: f.lines.join("\n"), ...(f.meta as Meta) });

/** Read one text frame; null when it is not a message of the stream. */
export function parseFeed(text: string): FeedMessage | null {
  try {
    const m = JSON.parse(text) as { t?: unknown };
    return m !== null && typeof m === "object" && typeof m.t === "string" ? (m as FeedMessage) : null;
  } catch {
    return null;
  }
}

export function applyFeed(f: Feed, m: FeedMessage): Applied {
  if (m.t === "screen") {
    const next: Feed = {
      rev: m.rev,
      lines: m.text.split("\n"),
      meta: { cols: m.cols, rows: m.rows, cursor: m.cursor, history: m.history, hidden: m.hidden },
    };
    return { feed: next, capture: capture(next) };
  }
  if (m.t === "diff") {
    if (f.rev === undefined || m.base !== f.rev) return { feed: f, resync: true };
    if (m.top < 0 || m.top > f.lines.length) return { feed: f, resync: true };
    const rest = f.lines.slice(m.top);
    if (m.at < 0 || m.at + m.drop > rest.length) return { feed: f, resync: true };
    const next: Feed = {
      rev: m.rev,
      lines: [...rest.slice(0, m.at), ...m.ins, ...rest.slice(m.at + m.drop)],
      meta: { cols: m.cols, rows: m.rows, cursor: m.cursor, history: m.history, hidden: m.hidden },
    };
    return { feed: next, capture: capture(next) };
  }
  if (m.t === "ok") return m.rev === f.rev ? { feed: f } : { feed: f, resync: true };
  if (m.t === "refused") return { feed: f, refused: m.reason ?? "The terminal did not open its view." };
  return { feed: f };
}

/** The lines a terminal shows at most, on the first read and on the live line alike. */
export const SHOWN_LINES = 400;

/** A terminal's text as plain lines: colour codes dropped, the empty rest of the screen cut off. */
export function plainLines(text: string): TermView["lines"] {
  // eslint-disable-next-line no-control-regex
  const all = text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "").split("\n");
  while (all.length && all[all.length - 1] === "") all.pop();
  return all.slice(-SHOWN_LINES).map((l) => ["", l]);
}

/**
 * One terminal's output while it is in front. The Space sends each new line by itself. The ordinary read answers whenever that line is not there: before its first screen, while it reconnects, and for a terminal
 * that has none.
 * Returns what ends it.
 */
export function followTerm(data: SurfaceData, input: { project: string; term: string }, on: (v: TermView) => void): () => void {
  let feed: Feed = EMPTY_FEED;
  let done = false;
  let offRead: (() => void) | null = null;
  let live = false;
  const read = (): void => {
    live = false;
    offRead ??= data.watch("work.term", input, (v) => {
      if (!done && !live) on(v as TermView);
    });
  };
  const line: StreamHandle = data.stream("work.term.live", input, {
    frame(f) {
      if (done || f === null || typeof f !== "object") return;
      const a = applyFeed(feed, f as FeedMessage);
      feed = a.feed;
      if (a.resync) line.send({ t: "resync" });
      if (!a.capture) return;
      live = true;
      offRead?.();
      offRead = null;
      on({ lines: plainLines(a.capture.text), running: true, hidden: a.capture.hidden });
    },
    state(s) {
      if (!done && (s === "reconnecting" || s === "unavailable")) read();
    },
  });
  read();
  return () => {
    done = true;
    offRead?.();
    line.close();
  };
}
