// The turns that are being written right now, per chat (chat streaming). The live socket carries `turn` frames from the host: a turn starts, text arrives in pieces, the turn ends, and
// the host says which chat message the finished turn became. Each turn gets one StreamStore (the same store the message list already renders with StreamText), so what is typed on the
// screen is the very text the saved message will hold. The finished message is a normal row that arrives through the usual re-read; this registry keeps the store a moment longer under
// that message's id, so the row appears with the words already in place and nothing jumps.
import { deviceNow } from "../device-now.ts";
import { createStreamStore } from "../../../../../ui/src/stream/store.ts";
import type { StreamStore } from "../../../../../ui/src/stream/store.ts";

export interface LiveTurn {
  turnId: string;
  threadId: string;
  agentId: string;
  store: StreamStore;
  /** writing: text may still come. ended: the turn is over and the message is being saved. */
  state: "writing" | "ended";
  /** The chat message this turn became, once the host has saved it. null: nothing was saved (the turn made no message). */
  messageId?: string | null;
  startedAt: number;
  /** The message that started the turn (the host says so with the first frame): the reply is placed after it. */
  triggerId?: string;
  /** The person the turn runs for, from the same frame: only they steer it. */
  asker?: string;
}

const helperOf = (v: unknown): { name: string } | undefined => (v && typeof v === "object" && "name" in v && typeof v.name === "string" ? { name: v.name } : undefined);

/** What a turn is doing right now, from the host's step and thinking frames: for the live line under a reply being written. Never persisted, never logged. */
export interface ActivityStep {
  id: string;
  name: string;
  state: "live" | "done" | "failed" | "waiting" | "stopped";
  /** who helped, on a step that was handed to a helper */
  by?: { name: string };
  /** what it touches, from the host in safe words ("model.ts", "stream pacing") */ detail?: string;
  /** the server's own sentence, when it began and how long it took, and a second line (lib/turn-steps.ts) */
  say?: string;
  began?: number;
  ms?: number;
  more?: string;
  /** when this device saw it start and end (a subagent's row keeps a clock from these) */
  at?: number;
  endedAt?: number;
}
export interface ActivitySnapshot {
  startedAt: number;
  thinking: string;
  steps: readonly ActivityStep[];
  /** What each subagent of the engine is on, by the id of the call that started it: its own lines, sent to the person the turn runs for alone (host/src/seams/engine.ts). */
  subs?: Readonly<Record<string, ReadonlyArray<{ name: string; detail?: string }>>>;
  /** The task line of each subagent, by its call's id: also the asker's alone. */
  titles?: Readonly<Record<string, string>>;
  version: number;
  /** the turn has ended: the mark settles */ done?: boolean;
}
export interface ActivityStore {
  get(): ActivitySnapshot;
  subscribe(l: () => void): () => void;
}

const THINKING_KEPT = 1_200;

export interface TurnStreams {
  /** The activity of the turn behind a row (`turn:<id>` while it writes, the saved message's id for a moment after). */
  activityOf(rowId: string): ActivityStore | undefined;
  /** One `turn` frame from the live socket. Anything else is ignored. */
  onFrame(frame: unknown): void;
  /** Turns of this chat that still show a row of their own, oldest first. The array identity changes only when the set or a state changes. */
  turnsOf(threadId: string): readonly LiveTurn[];
  /**
   * The turns this person asked for that began at or after `since`, whatever chat they are in: a chat that is still being made has no id to ask by, but its first reply can already be on its way. The array identity changes only when the
   * set or a state changes.
   */
  askedBy(asker: string, since: number): readonly LiveTurn[];
  /** The store behind a row: a turn's own id while it writes (`turn:<id>`), or the message id it became until the row is on screen. */
  streamOf(rowId: string): StreamStore | undefined;
  /** The row of this message is on screen: the turn behind it can go. */
  settle(messageId: string): void;
  subscribe(listener: () => void): () => void;
  /**
   * The turns a chat is writing right now with their text so far (engine.live_turns), asked when the chat opens and after a reconnect. A turn this device missed the start of is created and filled;
   * a turn it already follows takes only the part it lacks. Pieces that arrived first are held until the text so far is in, then the ones that follow it are added.
   */
  /** A piece arrived for a turn whose beginning this device never saw: the listener asks the host for the text so far (and calls seed). */
  onGap(l: (threadId: string) => void): () => void;
  seed(threadId: string, turns: readonly { turnId: string; agentId: string; text: string }[]): void;
  /** The link dropped: what was being written cannot finish here; the saved message will arrive by the normal re-read. */
  reset(): void;
  dispose(): void;
}

export interface TurnStreamOptions {
  now?: () => number;
  /** A turn that goes quiet this long is dropped (a lost link, a dead host). */
  quietMs?: number;
  /** How long a finished turn waits for its row before it goes. */
  settleMs?: number;
  makeStore?: () => StreamStore;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

export const turnRowId = (turnId: string): string => `turn:${turnId}`;

/** One frozen empty list, so a chat with no live turn reads the same array every time (a store's snapshot must be stable). */
const NONE: readonly LiveTurn[] = Object.freeze([]);

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function createTurnStreams(o: TurnStreamOptions = {}): TurnStreams {
  const now = o.now ?? deviceNow;
  const quietMs = o.quietMs ?? 90_000;
  const settleMs = o.settleMs ?? 10_000;
  const makeStore = o.makeStore ?? (() => createStreamStore());
  const setT =
    o.setTimer ??
    ((fn, ms) => {
      const h = setTimeout(fn, ms) as unknown as { unref?: () => void };
      h.unref?.();
      return h;
    }); // unref: a quiet turn's timer never keeps a server-side render or a test process alive
  const clearT = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const turns = new Map<string, LiveTurn>();
  const soFarOnly = new Set<string>(); // turns no frame has told of, only the words so far
  const timers = new Map<string, unknown>();
  const byThread = new Map<string, readonly LiveTurn[]>();
  const listeners = new Set<() => void>();
  const gapListeners = new Set<(threadId: string) => void>();
  const acts = new Map<string, { snap: ActivitySnapshot; ls: Set<() => void> }>();
  const actOf = (turnId: string): { snap: ActivitySnapshot; ls: Set<() => void> } => {
    let a = acts.get(turnId);
    if (!a) {
      a = {
        snap: { startedAt: turns.get(turnId)?.startedAt ?? now(), thinking: "", steps: [], version: 0 },
        ls: new Set(),
      };
      acts.set(turnId, a);
    }
    return a;
  };
  const touchAct = (turnId: string, patch: (s: ActivitySnapshot) => ActivitySnapshot): void => {
    const a = actOf(turnId);
    a.snap = { ...patch(a.snap), version: a.snap.version + 1 };
    for (const l of [...a.ls]) l();
  };
  const have = new Map<string, number>(); // turnId -> characters held in its store
  const held = new Map<string, Array<{ at: number; text: string }>>(); // pieces that arrived before the text so far
  // What a provider sends in a piece may be a whole sentence (a fast model answers in three or four chunks, a short reply in one); the screen shows it word by word, a few words each beat, faster the more
  // is waiting. Pacing is only for words arriving while someone watches. Words already received show at once the moment a row first looks at its store (a first render, a remount, a reload), so text a
  // person saw is never blanked; and a turn that ends while nobody watches shows everything at once. A watched turn that ends with words still waiting finishes them at the same pace, inside TAIL_MS.
  const waiting = new Map<string, string[]>(); // turnId -> words received and not yet shown
  const beats = new Map<string, unknown>();
  const PACE_MS = 45;
  const TAIL_MS = 1_500;
  const ending = new Map<string, number>(); // turnId -> the most words a beat must show now the turn is over; its store ends with the last word
  const settled = new Set<string>(); // turns whose saved row is on screen and is only waiting for the last words
  const watchers = new Map<string, number>(); // turnId -> rows looking at its store now
  const watched = (turnId: string): boolean => (watchers.get(turnId) ?? 0) > 0;
  const beat = (turnId: string): void => {
    beats.delete(turnId);
    const t = turns.get(turnId),
      q = waiting.get(turnId);
    if (!t || !q || q.length === 0) return;
    t.store.push(q.splice(0, Math.max(ending.get(turnId) ?? 1, Math.ceil(q.length / 10))).join(""));
    if (q.length > 0) {
      beats.set(
        turnId,
        setT(() => beat(turnId), PACE_MS),
      );
      return;
    }
    if (!ending.has(turnId)) return;
    ending.delete(turnId);
    t.store.end();
    if (settled.delete(turnId)) drop(turnId);
  };
  const reveal = (t: LiveTurn, text: string, instant: boolean): void => {
    if (instant) {
      t.store.push(text);
      return;
    }
    const q = waiting.get(t.turnId) ?? [];
    q.push(...(text.match(/\S+\s*|\s+/g) ?? []));
    waiting.set(t.turnId, q);
    if (!beats.has(t.turnId))
      beats.set(
        t.turnId,
        setT(() => beat(t.turnId), PACE_MS),
      );
  };
  const showAll = (t: LiveTurn): void => {
    const h = beats.get(t.turnId);
    if (h !== undefined) clearT(h);
    beats.delete(t.turnId);
    const q = waiting.get(t.turnId);
    waiting.delete(t.turnId);
    if (q && q.length > 0) t.store.push(q.join(""));
  };
  /** Show at once everything received and not yet shown; a turn already over ends with it. */
  const catchUp = (turnId: string): void => {
    const t = turns.get(turnId);
    if (!t) return;
    showAll(t);
    if (!ending.delete(turnId)) return;
    t.store.end();
    if (settled.delete(turnId)) drop(turnId);
  };
  /** The turn is over: end its store, now when nothing waits or nobody watches, else with the last paced word. */
  const finish = (t: LiveTurn): void => {
    const q = waiting.get(t.turnId);
    if (!q || q.length <= 3 || !watched(t.turnId)) {
      showAll(t);
      t.store.end();
      return;
    } // a last word or two has nothing to pace, and nobody watching sees no pace
    ending.set(t.turnId, Math.ceil(q.length / Math.floor(TAIL_MS / PACE_MS)));
  };
  const add = (t: LiveTurn, at: number | undefined, text: string, instant = false): boolean => {
    const n = have.get(t.turnId) ?? 0;
    if (at === undefined) {
      reveal(t, text, instant);
      have.set(t.turnId, n + text.length);
      return true;
    }
    if (at > n) return false;
    if (at + text.length <= n) return true;
    const rest = text.slice(n - at);
    reveal(t, rest, instant);
    have.set(t.turnId, n + rest.length);
    return true;
  };

  const rebuild = (threadId: string): void => {
    const list = [...turns.values()].filter((t) => t.threadId === threadId).sort((a, b) => a.startedAt - b.startedAt);
    byThread.set(threadId, list.length > 0 ? list : NONE);
  };
  let rev = 0;
  const asked = new Map<string, { rev: number; list: readonly LiveTurn[] }>();
  const tell = (threadId: string): void => {
    rev += 1;
    rebuild(threadId);
    for (const l of [...listeners]) l();
  };
  const arm = (turnId: string, ms: number): void => {
    const old = timers.get(turnId);
    if (old !== undefined) clearT(old);
    timers.set(
      turnId,
      setT(() => drop(turnId), ms),
    );
  };
  function drop(turnId: string): void {
    const t = turns.get(turnId);
    const h = timers.get(turnId);
    if (h !== undefined) clearT(h);
    timers.delete(turnId);
    if (!t) return;
    {
      const bh = beats.get(turnId);
      if (bh !== undefined) clearT(bh);
      beats.delete(turnId);
      waiting.delete(turnId);
      ending.delete(turnId);
      settled.delete(turnId);
      watchers.delete(turnId);
    }
    turns.delete(turnId);
    soFarOnly.delete(turnId);
    have.delete(turnId);
    held.delete(turnId);
    acts.delete(turnId);
    tell(t.threadId);
  }
  /** The store as rows see it: the first row to look shows what was already received, at once. */
  const lookedAt = (turnId: string, store: StreamStore): StreamStore => ({
    push: (d) => store.push(d),
    end: () => store.end(),
    reset: () => store.reset(),
    getSnapshot: () => store.getSnapshot(),
    stats: () => store.stats(),
    subscribe(l) {
      const n = (watchers.get(turnId) ?? 0) + 1;
      watchers.set(turnId, n);
      if (n === 1) catchUp(turnId);
      const off = store.subscribe(l);
      let on = true;
      return () => {
        if (!on) return;
        on = false;
        off();
        if (watchers.has(turnId)) watchers.set(turnId, Math.max(0, (watchers.get(turnId) ?? 1) - 1));
      };
    },
  });
  const ensure = (turnId: string, threadId: string, agentId: string): LiveTurn => {
    const have = turns.get(turnId);
    if (have) return have;
    const t: LiveTurn = {
      turnId,
      threadId,
      agentId,
      store: lookedAt(turnId, makeStore()),
      state: "writing",
      startedAt: now(),
    };
    turns.set(turnId, t);
    return t;
  };

  return {
    askedBy(asker, since) {
      const key = `${asker}@${since}`;
      const hit = asked.get(key);
      if (hit && hit.rev === rev) return hit.list;
      const list = [...turns.values()]
        .filter((x) => x.asker === asker && x.startedAt >= since)
        .sort((a, b) => a.startedAt - b.startedAt);
      const out = list.length > 0 ? list : NONE;
      if (asked.size > 20) asked.clear();
      asked.set(key, { rev, list: out });
      return out;
    },
    onFrame(frame) {
      if (typeof frame !== "object" || frame === null) return;
      const f = frame as { t?: unknown; turn?: unknown; delta?: unknown };
      if (f.t !== "turn" || typeof f.turn !== "string" || typeof f.delta !== "object" || f.delta === null) return;
      const d = f.delta as Record<string, unknown>;
      const threadId = str(d["threadId"]),
        agentId = str(d["agentId"]),
        kind = str(d["kind"]);
      if (threadId === "" || agentId === "") return;
      const turnId = f.turn;
      soFarOnly.delete(turnId);
      if (kind === "substeps" && Array.isArray(d["steps"])) {
        const t = ensure(turnId, threadId, agentId);
        if (t.state === "ended") return;
        arm(turnId, quietMs);
        for (const raw of d["steps"] as Array<Record<string, unknown>>) {
          const parent = str(raw["parent"]);
          if (parent === "") continue;
          if (raw["title"] === true) {
            if (str(raw["detail"]) !== "")
              touchAct(turnId, (s) => ({ ...s, titles: { ...(s.titles ?? {}), [parent]: str(raw["detail"]) } }));
            continue;
          }
          touchAct(turnId, (s) => {
            const list = [...(s.subs?.[parent] ?? [])];
            if (raw["phase"] === "call") list.push({ name: str(raw["name"]) });
            else if (raw["phase"] === "input" && list.length > 0 && str(raw["detail"]) !== "")
              list[list.length - 1] = { ...list[list.length - 1]!, detail: str(raw["detail"]) };
            return { ...s, subs: { ...(s.subs ?? {}), [parent]: list.slice(-8) } };
          });
        }
        return;
      }
      if (kind === "step" || kind === "steps" || kind === "thinking") {
        const t = ensure(turnId, threadId, agentId);
        if (t.state === "ended") return;
        arm(turnId, quietMs);
        if (kind === "thinking") {
          const text = str(d["text"]);
          if (text !== "") touchAct(turnId, (s) => ({ ...s, thinking: (s.thinking + text).slice(-THINKING_KEPT) }));
        } else {
          // the server gathers a busy turn's steps into one frame a second (modules/engine/live-coalesce.ts)
          for (const raw of kind === "steps" && Array.isArray(d["steps"])
            ? (d["steps"] as Array<Record<string, unknown>>)
            : [d]) {
            const id = str(raw["id"]),
              name = str(raw["name"]);
            if (id === "") continue;
            const told = {
              ...(typeof raw["say"] === "string" ? { say: raw["say"] } : {}),
              ...(typeof raw["at"] === "number" ? { began: raw["at"] } : {}),
              ...(typeof raw["ms"] === "number" ? { ms: raw["ms"] } : {}),
              ...(typeof raw["more"] === "string" ? { more: raw["more"] } : {}),
              ...(helperOf(raw["by"]) ? { by: helperOf(raw["by"])! } : {}),
            };
            if (raw["phase"] === "input") {
              const detail = str(raw["detail"]);
              if (detail !== "")
                touchAct(turnId, (s) => ({ ...s, steps: s.steps.map((x) => (x.id === id ? { ...x, detail, ...told } : x)) }));
            } else if (raw["phase"] === "call")
              touchAct(turnId, (s) =>
                s.steps.some((x) => x.id === id)
                  ? s
                  : { ...s, steps: [...s.steps, { id, name, state: "live" as const, at: now(), ...told }] },
              );
            else if (raw["launched"] !== true)
              // a result that only says the work STARTED (a helper launched in the background) does not end the step: its own end comes later, from the crew read
              touchAct(turnId, (s) => ({
                ...s,
                steps: s.steps.map((x) =>
                  x.id === id
                    ? {
                        ...x,
                        ...told,
                        state: raw["state"] === "waiting" || raw["state"] === "stopped" ? raw["state"] : raw["ok"] === false ? ("failed" as const) : ("done" as const),
                        endedAt: now(),
                      }
                    : x,
                ),
              }));
          }
        }
        return;
      }
      if (kind === "start" || kind === "delta") {
        const fresh = !turns.has(turnId);
        const t = ensure(turnId, threadId, agentId);
        if (kind === "start" && typeof d["triggerId"] === "string" && t.triggerId === undefined)
          t.triggerId = d["triggerId"];
        if (kind === "start" && typeof d["asker"] === "string") t.asker = d["asker"];
        if (kind === "delta") {
          const text = str(d["text"]);
          const at = typeof d["at"] === "number" ? (d["at"] as number) : undefined;
          if (text !== "" && !add(t, at, text)) {
            const q = held.get(turnId) ?? [];
            q.push({ at: at!, text });
            held.set(turnId, q);
            if (q.length === 1) for (const l of [...gapListeners]) l(threadId);
          }
        }
        arm(turnId, quietMs);
        if (fresh) tell(threadId);
        return;
      }
      if (kind === "end") {
        const t = turns.get(turnId);
        if (!t || t.state === "ended") return;
        // a reply that finished paces out its last words; a stopped or failed one shows what it has at once
        if (d["state"] === "done") finish(t);
        else {
          showAll(t);
          t.store.end();
        }
        if (acts.has(turnId)) touchAct(turnId, (s) => ({ ...s, done: true }));
        turns.set(turnId, { ...t, state: "ended" });
        arm(turnId, settleMs);
        tell(threadId);
        return;
      }
      if (kind === "final") {
        const t = turns.get(turnId);
        if (!t) return;
        const messageId =
          typeof d["messageId"] === "string" && d["messageId"] !== "" ? (d["messageId"] as string) : null;
        if (messageId === null) {
          drop(turnId);
          return;
        }
        if (t.state === "writing") finish(t);
        turns.set(turnId, { ...t, state: "ended", messageId });
        arm(turnId, settleMs);
        tell(threadId);
      }
    },
    onGap(l) {
      gapListeners.add(l);
      return () => {
        gapListeners.delete(l);
      };
    },
    seed(threadId, list) {
      // no frame ever came for it and the host no longer has it: it ended without this device hearing
      for (const t of turns.values()) if (t.threadId === threadId && soFarOnly.has(t.turnId) && !list.some((s) => s.turnId === t.turnId)) drop(t.turnId);
      for (const s of list) {
        if (s.turnId === "" || s.agentId === "") continue;
        const fresh = !turns.has(s.turnId);
        if (fresh) soFarOnly.add(s.turnId);
        const t = ensure(s.turnId, threadId, s.agentId);
        if (t.state === "ended") continue;
        add(t, 0, s.text, true);
        const q = held.get(s.turnId);
        if (q) {
          held.delete(s.turnId);
          for (const p of q) add(t, p.at, p.text);
        }
        arm(s.turnId, quietMs);
        if (fresh) tell(threadId);
      }
    },
    activityOf(rowId) {
      const turnId = rowId.startsWith("turn:")
        ? rowId.slice(5)
        : [...turns.values()].find((x) => x.messageId === rowId)?.turnId;
      if (turnId === undefined || !turns.has(turnId)) return undefined;
      return {
        get: () => actOf(turnId).snap,
        subscribe: (l) => {
          const a = actOf(turnId);
          a.ls.add(l);
          return () => {
            a.ls.delete(l);
          };
        },
      };
    },
    turnsOf: (threadId) => byThread.get(threadId) ?? NONE,
    streamOf(rowId) {
      if (rowId.startsWith("turn:")) return turns.get(rowId.slice(5))?.store;
      for (const t of turns.values()) if (t.messageId === rowId) return t.store;
      return undefined;
    },
    settle(messageId) {
      for (const t of turns.values())
        if (t.messageId === messageId) {
          // the row is on screen, and it reads this store until the last word is out
          if (ending.has(t.turnId)) settled.add(t.turnId);
          else drop(t.turnId);
          return;
        }
    },
    subscribe(l) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    reset() {
      const ids = [...turns.keys()];
      const threads = new Set([...turns.values()].map((t) => t.threadId));
      for (const id of ids) {
        const h = timers.get(id);
        if (h !== undefined) clearT(h);
        timers.delete(id);
      }
      for (const h of beats.values()) clearT(h);
      beats.clear();
      waiting.clear();
      ending.clear();
      settled.clear();
      watchers.clear();
      acts.clear();
      turns.clear();
      soFarOnly.clear();
      have.clear();
      held.clear();
      for (const th of threads) rebuild(th);
      if (ids.length) for (const l of [...listeners]) l();
    },
    dispose() {
      for (const h of [...timers.values(), ...beats.values()]) clearT(h);
      beats.clear();
      waiting.clear();
      ending.clear();
      settled.clear();
      watchers.clear();
      timers.clear();
      turns.clear();
      byThread.clear();
      listeners.clear();
      gapListeners.clear();
    },
  };
}
