// Renaming and removing a column (schema.apply, after schema.diff says what would go; Undo by schema.restore_field).
import { E, nf } from "./format.ts";
import type { Scope } from "./scope.ts";
import type { Col, Opts, TState } from "./types.ts";

export const COLUMN_PRESSES = ["colok", "colno", "colback"];

interface Check {
  previewToken?: string;
  confirm?: string[];
  rows?: number;
  why?: string;
}

export function installColumnJobs(Z: Scope): void {
  const V = Z.v;
  const why = (e: unknown): string => (e as { sentence?: string } | null)?.sentence ?? "";
  const redraw = (): void => void (!V.dead && Z.g && Z.f.render(Z.g));
  const values = (n: number): string => `${nf(n)} ${n === 1 ? "value" : "values"}`;
  const colsNow = (id: string, s: TState): Col[] => Z.f.colsOf(id, Z.f.SP(s));

  /** The two lines a column's menu gets. None for a person who may not change tables, or on a table kept somewhere else. */
  function columnItems(id: string, s: TState, key: string): Array<{ key: string; label: string }> {
    const t = Z.TABLES[id];
    if (!t?.own || t.readonly || !(V.ctx.may?.("schema.manage") ?? true)) return [];
    const at = colsNow(id, s).findIndex((c) => c.k === key);
    const col = colsNow(id, s)[at];
    if (!col || col.val) return [];
    return [{ key: "colname", label: "Rename column" }, ...(at > 0 ? [{ key: "colgone", label: "Remove column" }] : [])];
  }

  const askLine = (s: TState): string => {
    const a = s.colAsk;
    if (!a) return "";
    const no = '<button data-a="colno">Cancel</button>';
    if (a.what === "name")
      return `<div class="dt-fxs"><span class="dt-fxl">Rename ${E(a.t)}</span><span><input class="dt-nci" data-a="colin" value="${E(a.value)}" aria-label="New name of the column" autocomplete="off" spellcheck="false"></span><button data-a="colok">Rename</button>${no}</div>`;
    return `<div class="dt-fxs"><span class="dt-fxl">Remove ${E(a.t)}?</span><span>${E(values(a.rows))} go to Trash for 30 days. You can undo it right after.</span><button data-a="colok">Remove</button>${no}</div>`;
  };

  /** A column's menu line was picked. Removing asks the server first how much would go. */
  async function columnMenu(id: string, s: TState, what: string, key: string): Promise<void> {
    const col = colsNow(id, s).find((c) => c.k === key);
    if (!col) return;
    s.note = null;
    if (what === "colname") {
      s.colAsk = { what: "name", k: key, t: col.t, value: col.t };
      s.focusColName = true;
      return redraw();
    }
    try {
      const got = (await V.ctx.data.act("data.column-check", { id, key })) as Check;
      if (got.why) s.note = { text: `${col.t} can not be removed. ${got.why}` };
      else s.colAsk = { what: "gone", k: key, t: col.t, rows: got.rows ?? 0, token: got.previewToken ?? "", confirm: got.confirm ?? [] };
    } catch (e) {
      s.note = { text: `${col.t} can not be removed. ${why(e)}`.trim() };
    }
    redraw();
  }

  async function rename(id: string, s: TState): Promise<void> {
    const a = s.colAsk;
    if (a?.what !== "name") return;
    const title = a.value.trim();
    if (!title || title === a.t) {
      s.colAsk = null;
      return redraw();
    }
    s.colAsk = null;
    try {
      await V.ctx.data.act("data.column-rename", { id, key: a.k, title });
      const col = colsNow(id, s).find((c) => c.k === a.k);
      if (col) col.t = title;
      s.note = { text: `${a.t} is now called ${title}.` };
    } catch (e) {
      s.note = { text: `${a.t} was not renamed. ${why(e)}`.trim() };
    }
    redraw();
  }

  async function remove(id: string, s: TState): Promise<void> {
    const a = s.colAsk;
    const t = Z.TABLES[id];
    if (a?.what !== "gone" || !t) return;
    s.colAsk = null;
    s.note = { text: `Removing ${a.t}…` };
    redraw();
    try {
      await V.ctx.data.act("data.column-remove", { id, key: a.k, previewToken: a.token, confirm: a.confirm });
    } catch (e) {
      s.note = { text: `${a.t} was not removed. ${why(e)}`.trim() };
      return redraw();
    }
    const at = t.cols.findIndex((c) => c.k === a.k);
    const added = Object.values(s.sp).some((sp) => sp?.x.includes(a.k));
    const col = colsNow(id, s).find((c) => c.k === a.k) ?? { k: a.k, t: a.t, w: "124px" };
    if (at >= 0) t.cols.splice(at, 1);
    for (const sp of Object.values(s.sp)) if (sp) (sp.x = sp.x.filter((x) => x !== a.k)), (sp.f = sp.f.filter((f) => f.k !== a.k));
    if (s.sort[0] === a.k) s.sort = [t.cols[0]?.k ?? "", 1];
    s.note = { text: `Removed the column ${a.t}.`, column: { col, at: added || at < 0 ? t.cols.length : at } };
    redraw();
  }

  async function bringColumnBack(id: string, s: TState): Promise<void> {
    const was = s.note?.column;
    const t = Z.TABLES[id];
    if (!was || !t) return;
    s.note = { text: `Bringing back ${was.col.t}…` };
    redraw();
    try {
      await V.ctx.data.act("data.column-restore", { id, key: was.col.k });
      t.cols.splice(was.at, 0, was.col);
      s.note = { text: `Brought back the column ${was.col.t}.` };
    } catch (e) {
      s.note = { text: `${was.col.t} did not come back. ${why(e)}`.trim(), column: was };
    }
    redraw();
  }

  /** A press in the question line, or on the Undo after a column went. */
  function columnPress(_o: Opts, id: string, s: TState, a: string): void {
    if (a === "colno") s.colAsk = null;
    else if (a === "colback") void bringColumnBack(id, s);
    else if (s.colAsk?.what === "name") void rename(id, s);
    else void remove(id, s);
  }

  Object.assign(Z.f, { columnItems, askLine, columnMenu, columnPress });
}
