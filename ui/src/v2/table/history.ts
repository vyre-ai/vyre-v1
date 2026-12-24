// The table's history of changes: each step is a list of edits (one edit, or a fill or paste of many). Undo hands back the step with before and after swapped.
import type { EditRecord } from "./types.ts";

export interface History {
  done: EditRecord[][];
  undone: EditRecord[][];
}

const LIMIT = 100;

export const newHistory = (): History => ({ done: [], undone: [] });

/** A new change: it goes on the done list and clears what could have been redone. Edits that change nothing are left out. */
export function record(h: History, edits: readonly EditRecord[]): void {
  const real = edits.filter((e) => e.before !== e.after);
  if (!real.length) return;
  h.done.push(real);
  if (h.done.length > LIMIT) h.done.shift();
  h.undone.length = 0;
}

export const counts = (h: History): { undo: number; redo: number } => ({ undo: h.done.length, redo: h.undone.length });

/** The edits to write to take the last step back, or null. The step moves to the redo list only when `commitStep` is called after they were written. */
export function peekUndo(h: History): EditRecord[] | null {
  const s = h.done[h.done.length - 1];
  return s ? s.map((e) => ({ ...e, before: e.after, after: e.before })).reverse() : null;
}
export function peekRedo(h: History): EditRecord[] | null {
  const s = h.undone[h.undone.length - 1];
  return s ? s.map((e) => ({ ...e })) : null;
}
export function commitUndo(h: History): void {
  const s = h.done.pop();
  if (s) h.undone.push(s);
}
export function commitRedo(h: History): void {
  const s = h.undone.pop();
  if (s) h.done.push(s);
}
