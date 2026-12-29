// An agent's "open it here". The open chat opens what a new line names: once, only for the person it was for, and never from a line that was already there when the chat was read.

/** How often an open chat says it is on the screen; the server keeps it for 75 seconds. */
export const VIEWING_MS = 30_000;

/** Says now, and again while the chat stays open, that somebody is looking at it: "open it here" works only then. A hidden window has nothing "here". Returns the way to stop. */
export function keepViewing(say: () => Promise<unknown>, later: (ms: number, fn: () => void) => () => void): () => void {
  let stopped = false;
  let still = (): void => undefined;
  const tick = (): void => {
    if (stopped) return;
    if ((globalThis as { document?: { visibilityState?: string } }).document?.visibilityState !== "hidden") void say().catch(() => null); // standard-ok: unsaid, the agent is told to say "press the name"
    still = later(VIEWING_MS, tick);
  };
  tick();
  return () => {
    stopped = true;
    still();
  };
}

/** A line older than this was not asked for just now: a saved copy that is behind the Space does not open it. */
const RECENT_MS = 5 * 60_000;
/** Lines this window has opened, so a chat that is drawn again does not open them again. */
const done = new Set<string>();

export interface Opening {
  kind: string;
  id: string;
  title?: string;
}

type Line = { id?: string; open?: Opening; for?: string; ts?: number; offer?: { page?: boolean } };

export function createOpened(now: () => number, open: (t: Opening) => boolean | void | Promise<boolean>, shown: (thread: string, id: string) => void): (v: { thread: { id: string }; messages: readonly object[] } | null, me: string) => void {
  const known = new Map<string, Set<string>>();
  return (v, me) => {
    if (!v) return;
    const had = known.get(v.thread.id);
    const lines = (v.messages as readonly Line[]).flatMap((m) => (m.open && m.id ? [{ ...m, id: m.id, open: m.open }] : []));
    known.set(v.thread.id, new Set([...(had ?? []), ...lines.map((m) => m.id)]));
    if (!had) return;
    // a window nobody is looking at is not one the person said "here" to
    if ((globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === "hidden") return;
    for (const m of lines) {
      const key = v.thread.id + " " + m.id;
      if (had.has(m.id) || done.has(key) || !me || m.for !== me || (m.offer && !m.offer.page) || Math.abs(now() - (m.ts ?? 0)) > RECENT_MS) continue;
      done.add(key);
      // the agent says it is open only after this: a screen that could not open it says nothing
      const thread = v.thread.id;
      const id = m.open.id;
      const there = (ok: boolean | void): void => {
        if (ok !== false) shown(thread, id);
      };
      const got = open({ ...m.open });
      if (got instanceof Promise) void got.then(there, () => undefined);
      else there(got);
    }
  };
}
