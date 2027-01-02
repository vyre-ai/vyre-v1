// Editing in place and the history of changes: start, save through onEdit, undo and redo through onEdit too.
import { parseValue } from "./columns.ts";
import { commitRedo, commitUndo, counts, peekRedo, peekUndo, record } from "./history.ts";
import type { Host } from "./host.ts";
import { derive, rowIndex } from "./model.ts";
import type { Cell, EditRecord, TableRow } from "./types.ts";

export interface Editor {
  start(seed: string | null): void;
  cancel(): void;
  commit(after: { dr: number; dc: number } | null): Promise<void>;
  record(edits: readonly EditRecord[]): void;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  /** Someone else changed a value: patch it, and when a person has that cell open keep their text and say so. */
  external(rowId: string, key: string, value: Cell, by: string, shown?: string): void;
  /** Rows arrived from the caller: a value of the open cell that moved under the person is a change by someone else. */
  reconcile(before: readonly TableRow[]): void;
  /** The person's answer to "<by> changed this": keep their text, or take the other. */
  settle(take: boolean): void;
}

export function createEditor(h: Host): Editor {
  const m = h.m;
  const notify = (): void => m.opts.onHistory?.(counts(m.hist));
  const remember = (edits: readonly EditRecord[]): void => {
    if (!m.opts.undo) return;
    record(m.hist, edits);
    notify();
  };
  const patch = (id: string, key: string, text: string): void => {
    const col = m.opts.columns.find((c) => c.key === key);
    if (!col) return;
    const value = parseValue(col, text);
    m.rows = m.rows.map((r): TableRow => (r.id === id ? { ...r, [key]: value } : r));
  };

  const start = (seed: string | null): void => {
    const row = m.shown[m.cur.r];
    const col = m.cols[m.cur.c];
    if (!row || !col || !col.editable || !m.opts.onEdit) return;
    h.closePop();
    const raw = row[col.key];
    const text = col.picks || raw == null ? "" : String(raw);
    m.edit = { rowId: row.id, key: col.key, value: col.picks ? "" : seed ?? text, error: "", busy: false, base: text, clash: null, typed: seed !== null, pick: Math.max(0, col.choices?.indexOf(text) ?? 0) };
    h.paint(true);
    h.focusEditor(seed === null);
  };
  const cancel = (): void => {
    m.edit = null;
    h.paint(true);
    h.focusCur();
  };
  const commit = async (after: { dr: number; dc: number } | null): Promise<void> => {
    const e = m.edit;
    if (!e || e.busy) return;
    const row = m.shown[rowIndex(m, e.rowId)];
    const col = m.cols.find((c) => c.key === e.key);
    const save = m.opts.onEdit;
    if (!row || !col || !save || col.picks) return cancel();
    const before = row[col.key] == null ? "" : String(row[col.key]);
    if (e.value === before) {
      cancel();
      if (after) h.moveTo(m.cur.r + after.dr, m.cur.c + after.dc);
      return;
    }
    e.busy = true;
    e.error = "";
    h.paint(true);
    try {
      await save(row, col, e.value);
    } catch (err) {
      if (h.dead()) return;
      e.busy = false;
      e.error = err instanceof Error && err.message ? err.message : "That could not be saved.";
      h.paint(true);
      h.focusEditor(false);
      return;
    }
    if (h.dead()) return;
    patch(row.id, col.key, e.value);
    remember([{ rowId: row.id, key: col.key, before, after: e.value }]);
    m.edit = null;
    derive(m);
    const at = rowIndex(m, row.id);
    if (at >= 0) m.cur.r = at;
    h.status();
    h.paint(true);
    if (after) h.moveTo(m.cur.r + after.dr, m.cur.c + after.dc);
    else h.focusCur();
  };

  /** Write a step's edits through onEdit, one after the other; stop at the first that is refused. */
  const run = async (edits: EditRecord[] | null, done: () => void): Promise<boolean> => {
    const save = m.opts.onEdit;
    if (!edits || !save || m.edit) return false;
    for (const e of edits) {
      const row = m.rows.find((r) => r.id === e.rowId);
      const col = m.opts.columns.find((c) => c.key === e.key);
      if (!row || !col) return false;
      try {
        await save(row, col, e.after);
      } catch {
        return false;
      }
      if (h.dead()) return false;
      patch(e.rowId, e.key, e.after);
    }
    done();
    derive(m);
    h.status();
    h.paint(true);
    notify();
    return true;
  };

  const textOf = (v: Cell): string => (v == null ? "" : String(v));
  /** The open cell's value moved to `text` by someone else: keep the person's words and say so, unless the two now agree. */
  const flag = (text: string, by: string, shown: string): void => {
    const e = m.edit;
    if (!e) return;
    if (text !== e.base && text !== e.value) e.clash = { by, value: text, shown };
    e.base = text;
  };
  const external = (rowId: string, key: string, value: Cell, by: string, shown?: string): void => {
    if (!m.rows.some((r) => r.id === rowId)) return;
    m.rows = m.rows.map((r): TableRow => (r.id === rowId ? { ...r, [key]: value } : r));
    const e = m.edit;
    if (e && e.rowId === rowId && e.key === key) flag(textOf(value), by, shown ?? textOf(value));
    derive(m);
    h.status();
    h.paint(true);
  };
  const reconcile = (before: readonly TableRow[]): void => {
    const e = m.edit;
    if (!e || m.cols.find((c) => c.key === e.key)?.picks) return; // its ticks say what it holds; the field is only for finding
    if (e.busy) return; // while the person's own change is being saved, the new value is theirs
    const was = before.find((r) => r.id === e.rowId)?.[e.key];
    const now = m.rows.find((r) => r.id === e.rowId)?.[e.key];
    if (textOf(was) !== textOf(now)) flag(textOf(now), "Someone", textOf(now));
  };
  const settle = (take: boolean): void => {
    const e = m.edit;
    if (!e?.clash) return;
    if (take) e.value = e.clash.value;
    e.clash = null;
    h.paint(true);
    h.focusEditor(false);
  };

  return {
    external,
    reconcile,
    settle,
    start,
    cancel,
    commit,
    record: remember,
    undo: () => run(peekUndo(m.hist), () => commitUndo(m.hist)),
    redo: () => run(peekRedo(m.hist), () => commitRedo(m.hist)),
  };
}
