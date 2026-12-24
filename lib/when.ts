// "When this changes", once for everything that waits, warns or starts by itself: a change (or a slow clock) asks each watch its question again, as the person the watch is for, and a new yes is acted on once.
// A module keeps its own rows and exports what whenHooks returns as its `consumers` and `periodic`; the host runs them (host/src/daemon/consumers.ts). Nothing is stored here.
import { AsyncLocalStorage } from "node:async_hooks";
import type { HookEvent } from "../host/src/daemon/consumers.ts";
import { isKeptForRestart } from "../host/src/routes/errors.ts";

export interface Yes {
  state: "yes";
  /** The name of this yes (an event id, a day, "these three are done"). The same name is never acted on twice in a row: a yes that must act again after a no needs a new name, and an older yes can come round again if a later one is taken back: the name handed to the action is the same then. */
  key: string;
  says: string;
}
/** "unseen": the person it is for may not see the thing now. It is never read as a no. */
export type Answer = Yes | { state: "no" } | { state: "unseen" };
/** How what `fired` holds starts while the thing is hidden. */
export const UNSEEN = "unseen:";
// once a thing was hidden, the mark also counts how often, so the next time is told under a name of its own
const HIDDEN_BEFORE = /^(unseen|back):(\d+):([\s\S]*)$/;

/** What a watch's callbacks get: everything but announcing. An announcement is saved only if the whole round succeeds, a mark always; an action that is called is saved by itself. */
export type Quiet<C> = Omit<C, "emit">;
const refuse = (): never => {
  throw new Error("a watch acts by calling an action, not by announcing");
};
const quiet = <C extends object>(ctx: C): C => ({ ...ctx, emit: refuse });

export interface When<C, Row> {
  /** the events that can change an answer */
  on: readonly string[];
  /** also look on this rhythm, for what changes with no event (time passing, spending) and as the safety net */
  everyMs: number;
  /** the watches that a change, or with none the clock, may answer. A watch that ends after its yes is left out once marked. */
  open(ctx: Quiet<C>, change?: HookEvent): Row[] | Promise<Row[]>;
  /** what tells one watch from another */
  id(row: Row): string;
  /** the watch as it is now, undefined once it has ended: read again each time it is its turn, so two looks never act on the same old copy */
  get(ctx: Quiet<C>, id: string): Row | undefined | Promise<Row | undefined>;
  /** Asks now, reading only as the person the watch is for. Several answers (periods that ended meanwhile) are given oldest first; the newest says whether the thing is hidden now. */
  read(ctx: Quiet<C>, row: Row, change?: HookEvent): Promise<Answer | Answer[]>;
  /** the name of the yes last acted on */
  fired(row: Row): string | null;
  /** Runs before the yes is marked, and again if the server stops in between: hand `once` to what it calls as the idempotency key. */
  fire(ctx: Quiet<C>, row: Row, yes: Yes, once: string): Promise<unknown>;
  /** keeps the name (null: a no, so the watch may answer yes again) */
  mark(ctx: Quiet<C>, row: Row, key: string | null): void;
  /** what a watch does, once, when its person can no longer see the thing; with none it stays silent */
  unseen?(ctx: Quiet<C>, row: Row, once: string): Promise<unknown>;
}

type Log = { log?: { warn(msg: string, attrs?: Record<string, unknown>): void } };
const cls = (error: unknown): string => (error instanceof Error ? error.name : "refused");

const done = (): void => {};

// set while a watch of any kind is being asked or acted on: a look from in there must not wait
const acting = new AsyncLocalStorage<true>();

/** `look` asks one watch now: call it right after making one, since what it waits for may already be true. */
export function whenHooks<C extends Log, Row>(name: string, w: When<C, Row>) {
  // one look at a time at each watch: a change and the clock arriving together must not act twice
  const turns = new Map<string, Promise<unknown>>();

  function inTurn(id: string, run: () => Promise<void>): Promise<void> {
    const mine = (turns.get(id) ?? Promise.resolve()).then(() => acting.run(true, run));
    // the line for this watch is free again however the look ended; the caller of `mine` hears a failure
    const free = (): void => {
      if (turns.get(id) === over) turns.delete(id);
    };
    const over: Promise<void> = mine.then(free, free);
    turns.set(id, over);
    return mine;
  }

  async function ask(ctx: C, id: string, change?: HookEvent): Promise<void> {
    const row = await w.get(ctx, id);
    if (row === undefined) return;
    const answers = [await w.read(ctx, row, change)].flat();
    let stored = w.fired(row);
    const parts = HIDDEN_BEFORE.exec(stored ?? "");
    let hidden = parts?.[1] === "unseen";
    let times = parts ? Number(parts[2]) : 0;
    /** the name of the yes last acted on, also while it is hidden */
    let acted = parts ? parts[3] || null : stored;
    // what was acted on already, and every period before it, is done with
    const upTo = answers.findIndex((a) => a.state === "yes" && a.key === acted);
    // a no forgets the last yes only when no period still says yes, or that old yes would be acted on at every look
    const anyYes = answers.some((a) => a.state === "yes");
    const keep = (key: string | null, hide = hidden): void => {
      acted = key;
      hidden = hide;
      const next = hide || times > 0 ? `${hide ? UNSEEN : "back:"}${times}:${key ?? ""}` : key;
      if (next !== stored) w.mark(ctx, row, (stored = next));
    };
    // somebody may have ended the watch while it was being asked
    const ended = async (): Promise<boolean> => (await w.get(ctx, id)) === undefined;
    for (const [i, a] of answers.entries()) {
      if (a.state === "yes") {
        if (i < upTo) continue;
        if (a.key !== acted) {
          if (await ended()) return;
          await w.fire(ctx, row, a, `${name}/${id}/${a.key}`);
        }
        keep(a.key);
      } else if (a.state === "no") keep(anyYes ? acted : null);
    }
    // only the newest answer says whether the thing is hidden now, or an older one would switch it back at every look
    const newest = answers.at(-1);
    if (newest === undefined) return;
    if (newest.state !== "unseen") keep(acted, false);
    else if (w.unseen && !hidden) {
      if (await ended()) return;
      await w.unseen(ctx, row, `${name}/${id}/unseen/${times + 1}`);
      times += 1;
      keep(acted, true);
    }
  }

  const warn = (ctx: C, msg: string, error: unknown): void => ctx.log?.warn(msg, { watch: name, cls: cls(error) });

  /** One watch that fails never stops the others. Afterwards a stop of the server is thrown before any other failure, so the host does not count it as a try. */
  async function pass(given: C, change?: HookEvent): Promise<void> {
    const ctx = quiet(given);
    let rows: Row[];
    try {
      rows = await w.open(ctx, change);
    } catch (error) {
      warn(ctx, "the watches could not be listed", error);
      throw error;
    }
    let failed: { error: unknown } | undefined;
    for (const row of rows) {
      const id = w.id(row);
      try {
        await inTurn(id, () => ask(ctx, id, change));
      } catch (error) {
        if (!failed || isKeptForRestart(error)) failed = { error };
        warn(ctx, "a watch was not read or not acted on", error);
      }
    }
    if (failed) throw failed.error;
  }

  /** From inside a watch's action it answers at once and looks right after: waiting there could wait for itself. */
  function look(given: C, id: string): Promise<void> {
    const ctx = quiet(given);
    const inside = acting.getStore() === true;
    const looked = inTurn(id, () => ask(ctx, id));
    if (!inside) return looked;
    // a failure here is seen again by the clock
    void looked.catch((error: unknown) => warn(ctx, "a new watch was not read or not acted on", error));
    return Promise.resolve();
  }

  return {
    consumers: { [name]: { on: w.on, run: (ctx: C, change: HookEvent) => pass(ctx, change) } },
    // the clock comes round again by itself: pass() has already logged what failed
    periodic: { [name]: { everyMs: w.everyMs, run: (ctx: C) => pass(ctx).then(done, done) } },
    look,
  };
}
