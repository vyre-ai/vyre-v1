// How long an agent really worked on the answer it is on, and what that used, for the work beside a chat (work-view.ts). Waiting for a person is not work: the clock stands still from the card to the answer.
// It begins with the last message a person wrote, not with the first one of the evening. A number that nobody measured is left out.
import type { EngineCtx } from "../projections.ts";
import { num, optNum, str } from "./extra/util.ts";
import type { Row } from "./extra/util.ts";
import type { Question, Span } from "./work-piece.ts";

type Db = EngineCtx["db"];
export interface Use {
  /** All that was read, what came from the cache included. */
  tokensIn: number;
  tokensOut: number;
  cachedIn?: number;
}
export interface Answer extends Partial<Use> {
  workedMs: number;
  /** Only the reader's own, and only once nothing runs: a running turn has no price yet. */
  costMicros?: number;
}
export interface WaitsFor {
  kind: "signin" | "answer" | "approval";
  site?: string;
}
/** One turn as this file needs it. */
export interface Worked extends Span {
  turn?: Row;
  request: string;
  byHand: boolean;
}
/** What was kept beside a turn: when it stopped to wait, and what of its reading came from the cache. */
export interface Kept {
  parkedAt?: number;
  cachedIn?: number;
}

// what the turns still running have used so far: the record gets it when the turn ends
const HELD = 500;
const latest = new WeakMap<Db, Map<string, Use>>();
export function noteUse(db: Db, turnId: string, use: Use): void {
  const m = latest.get(db) ?? new Map<string, Use>();
  latest.set(db, m);
  m.delete(turnId);
  m.set(turnId, use);
  if (m.size > HELD) m.delete(m.keys().next().value as string);
}

/** A card that stops the one who asked. A command that is only offered to run does not. */
export const stopsWork = (q: Question): boolean => q.blockId !== undefined && q.card?.kind !== "terminal";

/** What an agent that needs a person waits for. `held`: a step of it waits for a yes. */
export function waitsFor(asks: readonly Question[], held: boolean): WaitsFor {
  const card = asks.find(stopsWork);
  if (card?.card?.kind === "signin") return { kind: "signin", ...(card.card.site ? { site: card.card.site } : {}) };
  if (card) return { kind: "answer" };
  return { kind: held || asks.some((q) => q.blockId !== undefined) ? "approval" : "answer" };
}

/** The turns of the answer an agent is on: from the last request a person wrote, every try of it included. */
function ofAnswer(turns: readonly Worked[]): readonly Worked[] {
  const last = turns.filter((t) => t.byHand).reduce<Worked | undefined>((m, t) => (m === undefined || t.from >= m.from ? t : m), undefined);
  if (!last) return turns;
  const from = Math.min(...turns.filter((t) => t.request === last.request).map((t) => t.from));
  return turns.filter((t) => t.from >= from);
}

/** The pieces of a turn in which it worked: up to where it stopped to wait, without the time a card of its own was open. */
function stretches(t: Worked, kept: Kept | undefined, cards: readonly Question[], at: number): Array<[number, number]> {
  const end = Math.min(kept?.parkedAt ?? Infinity, optNum(t.turn?.["ended_at"]) ?? Infinity, t.to ?? Infinity, at);
  let left: Array<[number, number]> = [[t.from, end]];
  for (const q of cards.filter((c) => c.from >= t.from && c.from <= end)) {
    const to = q.to ?? Infinity;
    left = left.flatMap(([a, b]): Array<[number, number]> => [
      [a, Math.min(b, q.from)],
      [Math.max(a, to), b],
    ]);
  }
  return left.filter(([a, b]) => b > a);
}

/** Two turns at once are one stretch of time, not two. */
function lengthOf(spans: Array<[number, number]>): number {
  let sum = 0;
  let reached = -Infinity;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    sum += Math.max(0, b - Math.max(a, reached));
    reached = Math.max(reached, b);
  }
  return sum;
}

/** The time and the use of the answer an agent is on, at that moment. Nothing when it has not begun. */
export function answerOf(o: { db: Db; tries: readonly Worked[]; cards: readonly Question[]; kept: ReadonlyMap<string, Kept>; me: string; at: number }): Answer | undefined {
  const turns = ofAnswer(o.tries.filter((t) => t.turn !== undefined));
  if (turns.length === 0) return undefined;
  const cards = o.cards.filter(stopsWork);
  const idOf = (t: Worked): string => str(t.turn!["turn_id"]);
  // a turn that waits has its use on its record already
  const runs = (t: Worked): boolean => t.turn!["state"] !== "waiting" && (optNum(t.turn!["ended_at"]) ?? Infinity) > o.at;
  const uses = turns.flatMap((t): Use[] => {
    if (runs(t)) {
      const use = latest.get(o.db)?.get(idOf(t));
      return use ? [use] : [];
    }
    const cachedIn = o.kept.get(idOf(t))?.cachedIn;
    return [{ tokensIn: num(t.turn!["tokens_in"]), tokensOut: num(t.turn!["tokens_out"]), ...(cachedIn === undefined ? {} : { cachedIn }) }];
  });
  const sum = (of: (u: Use) => number | undefined): number => uses.reduce((n, u) => n + (of(u) ?? 0), 0);
  const own = turns.filter((t) => t.turn!["asker"] === o.me);
  return {
    workedMs: lengthOf(turns.flatMap((t) => stretches(t, o.kept.get(idOf(t)), cards, o.at))),
    ...(uses.length ? { tokensIn: sum((u) => u.tokensIn), tokensOut: sum((u) => u.tokensOut) } : {}),
    ...(uses.some((u) => u.cachedIn !== undefined) ? { cachedIn: sum((u) => u.cachedIn) } : {}),
    ...(own.length && !turns.some(runs) ? { costMicros: own.reduce((n, t) => n + num(t.turn!["cost_micros"]), 0) } : {}),
  };
}
