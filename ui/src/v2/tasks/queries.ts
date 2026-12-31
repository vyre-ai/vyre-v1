// What the Tasks page reads and does (surface contract, BUILD-2.0-SURFACE-LANES.md).
import type { Ask } from "../shell/types.ts";

export interface Row {
  id: string;
  kind: string;
  title: string;
  state: string;
  blocked: boolean;
  /** Whose it is. Empty when it waits for a whole team and nobody took it yet. */
  who: string;
  /** Who made it. */
  by: string;
  due?: number;
  createdAt: number;
  updatedAt: number;
  yourTurn: boolean;
}
export interface Named { id: string; name: string }
/** What a press on a task opens. No `open`: no chat or project holds it, so its own words are shown in the list. */
export interface Place { title?: string; text: string; open: { kind: string; id?: string; title?: string } | null }

export type Queries = {
  "tasks.mine": { in: { done: boolean }; out: Row[] };
  "tasks.given": { in: { done: boolean }; out: Row[] };
  /** What waits on the person, with its two answers: the same list as Needs you. */
  "tasks.asks": { in: Record<string, never>; out: Ask[] };
  "tasks.place": { in: { id: string }; out: Place };
};

export type Actions = {
  /** Answers the state it is in now: a task somebody checks is handed in, not finished. */
  "tasks.finish": { in: { id: string }; out: { state: string } };
  "tasks.reopen": { in: { id: string }; out: { state: string } };
  /** Yes or no to a request. */
  "tasks.yes": { in: { ask: string; key?: string }; out: unknown };
  "tasks.no": { in: { ask: string; note: string; key?: string }; out: unknown };
  /** Work that was handed in: taken, or sent back. */
  "tasks.accept": { in: { ask: string }; out: unknown };
  "tasks.back": { in: { ask: string; note: string }; out: unknown };
};
