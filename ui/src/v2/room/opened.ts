// An agent's "open it here". The open chat opens what a new line names: once, only for the person it was for, and never from a line that was already there when the chat was read.
import type { ThreadView } from "./queries.ts";

/** A line older than this was not asked for just now: a saved copy that is behind the Space does not open it. */
const RECENT_MS = 5 * 60_000;
/** Lines this window has opened, so a chat that is drawn again does not open them again. */
const done = new Set<string>();

export interface Opening {
  kind: string;
  id: string;
  title?: string;
}

export function createOpened(now: () => number, open: (t: Opening) => void): (v: ThreadView | null, me: string) => void {
  const known = new Map<string, Set<string>>();
  return (v, me) => {
    if (!v) return;
    const had = known.get(v.thread.id);
    const lines = v.messages.flatMap((m) => (m.k === "line" && m.open ? [m] : []));
    known.set(v.thread.id, new Set([...(had ?? []), ...lines.map((m) => m.id)]));
    if (!had) return;
    // a window nobody is looking at is not one the person said "here" to
    if ((globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === "hidden") return;
    for (const m of lines) {
      const key = v.thread.id + " " + m.id;
      if (had.has(m.id) || done.has(key) || !me || m.for !== me || Math.abs(now() - (m.ts ?? 0)) > RECENT_MS) continue;
      done.add(key);
      open({ ...(m.open as Opening) });
    }
  };
}
