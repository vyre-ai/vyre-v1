// The requests a chat is parked on: the words of each card, and whether it still asks. The message keeps its waiting mark after the request is decided, so only the request says it is over.
import { loadHold, yoursOf } from "./hold.ts";
import type { HoldWords } from "./hold.ts";
import type { RawHold, ThreadView } from "./queries.ts";
import type { Message } from "./queries.ts";
import type { CardState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";

export interface Asks {
  read(v: Pick<ThreadView, "messages"> | null): void;
  /** Allow or Deny. The words to show when nothing was sent, null when it was; a refusal is thrown after the card is read again. */
  answer(thread: string, ask: Extract<Message, { k: "ask" }>, yes: boolean): Promise<string | null>;
  /** A press on a choice of a question (`key`), or on its Answer button. Returns like `answer`. */
  question(thread: string, ask: Extract<Message, { k: "ask" }>, key?: string): Promise<string | null>;
  stop(): void;
}

export function createAsks(ctx: SurfaceCtx, state: CardState, agentName: (id: string) => string, repaint: () => void, alive: () => boolean): Asks {
  const following = new Map<string, () => void>();
  /** the request each card was drawn from */
  const drawn = new Map<string, RawHold>();
  const load = new Map<string, () => Promise<void>>();
  const latest = new Map<string, number>();
  const busy = new Set<string>();
  /** Reads the request again. False when the card no longer says what it says: it is drawn anew. */
  const same = async (task: string): Promise<boolean> => {
    const now = (await ctx.data.get("room.hold", { task }).catch(() => null)) as RawHold | null;
    if (!now || !changed(drawn.get(task), now)) return true;
    delete state.unfolded?.[task];
    await load.get(task)?.();
    return false;
  };
  return {
    read(v) {
      for (const m of v?.messages ?? []) {
        if (m.k !== "ask" || !m.task || following.has(m.task)) continue;
        const task = m.task;
        state.checking[task] = true;
        const words: HoldWords = { agent: agentName(m.by), nameOf: (id) => state.people.get(id)?.name, yours: yoursOf(() => ctx.now()), now: () => ctx.now() };
        load.set(task, () => {
          const turn = (latest.get(task) ?? 0) + 1;
          latest.set(task, turn);
          return loadHold(ctx.data, task, words, (hv, raw) => {
            if (!alive() || latest.get(task) !== turn) return;
            drawn.set(task, raw);
            state.holds[task] = state.holds[task]?.closed ? { ...hv, closed: true } : hv;
            delete state.checking[task];
            repaint();
          }).then((got) => {
            if (got !== "not yours" || !alive() || latest.get(task) !== turn) return;
            // closed here: there is nothing for this person to answer
            state.holds[task] = { question: m.question, what: "", to: [], rows: [], closed: true };
            delete state.checking[task];
            repaint();
          });
        });
        // decided here or on another screen, or changed while the card waits
        following.set(task, ctx.data.watch("room.hold", { task }, (raw) => {
          const next = raw as RawHold | null;
          if (!alive() || !next) return;
          const shown = state.holds[task];
          if (next.closed) {
            if (shown?.closed) return;
            state.holds[task] = { ...(shown ?? { question: m.question, what: "", to: [], rows: [] }), closed: true };
            repaint();
          } else if (changed(drawn.get(task), next)) {
            // new words are read from the start: a long text is opened again before Allow
            delete state.unfolded?.[task];
            void load.get(task)?.();
          }
        }));
        void load.get(task)?.().finally(() => {
          // a read that failed leaves the plain card: it still asks
          if (!alive() || !state.checking[task]) return;
          delete state.checking[task];
          repaint();
        });
      }
    },
    async question(thread, ask, key) {
      const { id, q } = ask;
      if (!q || busy.has(id)) return null;
      if (key !== undefined && q.mode === "multi") {
        const now = state.picked?.[id] ?? [];
        (state.picked ??= {})[id] = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
        repaint();
        return null;
      }
      const text = key === undefined ? (state.typed?.[id] ?? "").trim() : "";
      const keys = key !== undefined ? [key] : q.mode === "multi" ? (state.picked?.[id] ?? []) : [];
      if (!keys.length && !text) return "Pick an answer or write one.";
      busy.add(id);
      try {
        await ctx.data.act("room.answer.question", { thread, block: q.block, keys, ...(text ? { text } : {}) });
        return null;
      } finally {
        busy.delete(id);
      }
    },
    async answer(thread, ask, yes) {
      const { id, task } = ask;
      // one answer at a time: a second press while the first is away does nothing
      if (busy.has(id)) return null;
      busy.add(id);
      try {
        if (ask.plan) {
          await ctx.data.act(yes ? "room.plan.approve" : "room.plan.reject", { thread, plan: ask.plan.id });
          return null;
        }
        // Allow goes only for the words on the card: a request that changed since is drawn anew and waits to be read
        if (yes && task && !(await same(task))) return "This changed. Read it again, then allow it.";
        const digest = yes && task ? drawn.get(task)?.digest : undefined;
        try {
          await ctx.data.act("room.answer", { thread, ask: id, answer: yes ? "yes" : "no", ...(digest ? { digest } : {}) });
        } catch (e) {
          if (task) await same(task);
          // the card drawn again may already say this: never the same sentence twice
          if (task && e instanceof Error && state.holds[task]?.note === e.message) return null;
          throw e;
        }
        return null;
      } finally {
        busy.delete(id);
      }
    },
    stop() {
      for (const u of following.values()) u();
      following.clear();
    },
  };
}

/** Whether the request says something else than what was drawn. */
const changed = (was: RawHold | undefined, now: RawHold): boolean => !!was && !now.closed && JSON.stringify([was.title, was.summary, was.blocks, was.digest]) !== JSON.stringify([now.title, now.summary, now.blocks, now.digest]);
