// The work in the replies under a chat's messages, for the lines above its box. In a channel agents answer there. Each thread with work in it is followed like an open chat; the words of the answer
// are left out, because they are read in the replies.
import type { StreamHandle } from "../surface.ts";
import type { LiveNow } from "./queries.ts";
import { createLive, rowsOf } from "./turns.ts";

/** One agent the server says is writing in a thread under the open chat. */
export interface Under { by: string; text: string; thread: string }

export interface UnderHost {
  /** follows the turns of one thread (session.turns) */
  open(thread: string, frame: (f: unknown) => void): Pick<StreamHandle, "close">;
  nameOf(id: string): string;
  later(ms: number, fn: () => void): unknown;
  onRows(rows: LiveNow[]): void;
}

interface Followed { live: ReturnType<typeof createLive>; rows: LiveNow[]; /** the agents whose answer has begun */ wrote: Map<string, string>; close(): void }

export function createUnder(host: UnderHost) {
  const threads = new Map<string, Followed>();
  let shown = "[]";
  const tell = (): void => {
    const rows = [...threads].flatMap(([thread, f]) =>
      f.rows.map((r): LiveNow => ({ ...r, thread, ...(!r.now && [...f.wrote.values()].includes(r.by) ? { now: "Writing" } : {}) })),
    );
    const now = JSON.stringify(rows);
    if (now === shown) return;
    shown = now;
    host.onRows(rows);
  };
  const follow = (thread: string): Followed => {
    const by = new Map<string, string>();
    const live = createLive(host.nameOf, (l) => {
      f.rows = rowsOf(l).map(({ also: _others, ...own }) => own);
      tell();
    }, async () => undefined, host.later);
    const f: Followed = { live, rows: [], wrote: new Map(), close: () => undefined };
    threads.set(thread, f);
    const stream = host.open(thread, (frame) => {
      if (threads.get(thread) !== f) return;
      const m = frame as { type?: string; turnId?: string; agentId?: string };
      const turn = m.turnId ?? "";
      if (m.type === "start") by.set(turn, m.agentId ?? "");
      if (m.type === "text") {
        f.wrote.set(turn, by.get(turn) ?? "");
        return tell();
      }
      if (m.type === "end") (f.wrote.delete(turn), by.delete(turn));
      live.frame(frame, thread);
    });
    f.close = () => stream.close();
    return f;
  };
  const drop = (thread: string, f: Followed): void => {
    threads.delete(thread);
    f.close();
  };
  return {
    /** Everyone the server says is at work under the chat now. A thread nobody works in any more is let go. */
    read(all: readonly Under[]): void {
      for (const [thread, f] of [...threads]) if (!all.some((t) => t.thread === thread)) drop(thread, f);
      for (const thread of new Set(all.map((t) => t.thread)))
        (threads.get(thread) ?? follow(thread)).live.read(
          all.filter((t) => t.thread === thread).map((t) => ({ by: t.by, text: host.nameOf(t.by) + " is writing" + (t.text ? ": " + t.text : "") })),
        );
      tell();
    },
    reset(): void {
      for (const [thread, f] of [...threads]) drop(thread, f);
      shown = "[]";
    },
  };
}
