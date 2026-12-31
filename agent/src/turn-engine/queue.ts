// thread_queue (ARCH 6.1): one ordered queue per thread. Highest priority first, then qseq. Interrupts are priority 10.
import type { QueueItem } from "./types.ts";

export const PRIORITY_INTERRUPT = 10;

/** `after`: the rows it goes on with; the store copies their word. */
export type NewItem = Omit<QueueItem, "qseq" | "state"> & { after?: readonly number[] };

export interface QueueStore {
  enqueue(item: NewItem): QueueItem;
  /** The next queued item, not removed. With `accept`, the first queued item it accepts (one turn per agent: a row whose agent is busy is skipped, never reordered). */
  peek(threadId: string, accept?: (item: QueueItem) => boolean): QueueItem | null;
  /** Mark the next queued item (the first one `accept` takes) running and return it. */
  dequeue(threadId: string, accept?: (item: QueueItem) => boolean): QueueItem | null;
  /** Queued steering rows for an agent, oldest first. */
  steerable(threadId: string, agentId: string): QueueItem[];
  /** A row put back to `queued` stands on its own again: it is no longer part of another row's turn. */
  setState(threadId: string, qseq: number, state: QueueItem["state"], stopReason?: string): void;
  /** These waiting messages are read in the turn of row `into`, together with whatever was to be read with them. */
  fold(threadId: string, into: number, qseqs: readonly number[]): void;
  /** What was to be read with row `from` is read with row `to` (the same message in the queue again). */
  relink(threadId: string, from: number, to: number): void;
  /** The turn of this row called a tool. Written before the tool runs, so a crash in the middle of it still counts. */
  touch(threadId: string, qseq: number): void;
  /** This turn is the one that runs the row now. Written before anything it does, so a restart finds what it did. */
  began(threadId: string, qseq: number, turnId: string): void;
  /** What the row is for now (home-turn.ts), or null for a turn like any other. Written before what follows from it. */
  about(threadId: string, qseq: number, about: string | null): void;
  /** Back in the queue, and not started before `until`: what an account limit stopped. `tell`: the chat is told this time, so it is kept and not told again. */
  hold(threadId: string, qseq: number, until: number, tell?: boolean): void;
  /** Cancel every queued row (stop all), or only one agent's rows. Returns the rows cancelled. */
  cancelQueued(threadId: string, agentId?: string): QueueItem[];
  /** Rows left in `running` state (their worker died). */
  running(threadId: string): QueueItem[];
  list(threadId: string): QueueItem[];
}

export function createMemoryQueue(): QueueStore {
  const rows = new Map<string, QueueItem[]>();
  const seq = new Map<string, number>();
  const of = (t: string): QueueItem[] => {
    let r = rows.get(t);
    if (!r) {
      r = [];
      rows.set(t, r);
    }
    return r;
  };
  const order = (a: QueueItem, b: QueueItem): number => b.priority - a.priority || a.qseq - b.qseq;
  const queued = (t: string): QueueItem[] =>
    of(t)
      .filter((r) => r.state === "queued")
      .sort(order);

  const relink = (t: string, from: number, to: number): void => {
    for (const r of of(t)) if (r.into === from) r.into = to;
  };

  return {
    enqueue(item) {
      const qseq = (seq.get(item.threadId) ?? 0) + 1;
      seq.set(item.threadId, qseq);
      const row: QueueItem = { ...item, qseq, state: "queued" };
      of(item.threadId).push(row);
      return row;
    },
    peek: (t, accept) => queued(t).find((r) => !accept || accept(r)) ?? null,
    dequeue(t, accept) {
      const next = queued(t).find((r) => !accept || accept(r));
      if (!next) return null;
      next.state = "running";
      return next;
    },
    steerable: (t, agentId) =>
      queued(t)
        .filter((r) => r.steer && r.kind === "message" && r.agentId === agentId)
        .sort((a, b) => a.qseq - b.qseq),
    setState(t, qseq, state, stopReason) {
      const row = of(t).find((r) => r.qseq === qseq);
      if (row) {
        row.state = state;
        if (state === "queued") delete row.into;
        if (stopReason !== undefined) row.stopReason = stopReason;
      }
    },
    fold(t, into, qseqs) {
      for (const q of qseqs) {
        const row = of(t).find((r) => r.qseq === q);
        if (!row) continue;
        relink(t, q, into);
        row.state = "consumed";
        row.into = into;
      }
    },
    relink,
    touch(t, qseq) {
      const row = of(t).find((r) => r.qseq === qseq);
      if (row) row.touched = true;
    },
    began(t, qseq, turnId) {
      const row = of(t).find((r) => r.qseq === qseq);
      if (row) row.turnId = turnId;
    },
    about(t, qseq, about) {
      const row = of(t).find((r) => r.qseq === qseq);
      if (!row) return;
      if (about === null) delete row.about;
      else row.about = about;
    },
    hold(t, qseq, until, tell) {
      const row = of(t).find((r) => r.qseq === qseq);
      if (!row) return;
      row.state = "queued";
      row.heldUntil = until;
      if (tell) row.toldUntil = until;
      delete row.into;
    },
    cancelQueued(t, agentId) {
      const out = queued(t).filter((r) => agentId === undefined || r.agentId === agentId);
      for (const r of out) r.state = "cancelled";
      return out;
    },
    running: (t) => of(t).filter((r) => r.state === "running"),
    list: (t) => of(t).slice(),
  };
}
