// A column's own menu: rename, change kind, required, allowed in emails, move and remove (schema.apply; schema.diff first where values would go).
import { currentZones, dateIn } from "../../../../lib/zones.ts";
import { choiceEntries, choicesIn, KINDS, listOf, withChoices } from "./field-cols.ts";

const LABELS = ["public", "internal", "confidential", "restricted"] as const;
import { E, nf } from "./format.ts";
import type { Scope } from "./scope.ts";
import type { Col, Opts, TState } from "./types.ts";

export const COLUMN_PRESSES = ["colok", "colno", "colback", "colshow"];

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

  const kindName = (k: string): string => KINDS.find((x) => x[0] === k)?.[1] ?? k;

  /** The shown column this one can trade places with. A table shows its first eight fields and every added one, so a move never takes a column out of sight. */
  function beside(id: string, s: TState, key: string, by: -1 | 1): string | null {
    const cols = colsNow(id, s);
    const at = cols.findIndex((c) => c.k === key);
    const other = at > 0 && at + by > 0 ? cols[at + by] : undefined;
    const order = Z.TABLES[id]?.order ?? [];
    if (!other || other.val) return null;
    const i = order.indexOf(key);
    const j = order.indexOf(other.k);
    const stays = (i < 8 && j < 8) || (key.startsWith("added_") && other.k.startsWith("added_"));
    return i >= 0 && j >= 0 && stays ? other.k : null;
  }

  /** The lines a column's menu gets. None for a person who may not change tables, or on a table kept somewhere else. */
  function columnItems(id: string, s: TState, key: string): Array<{ key: string; label: string }> {
    const t = Z.TABLES[id];
    if (!t?.own || t.readonly || !(V.ctx.may?.("schema.manage") ?? true)) return [];
    const at = colsNow(id, s).findIndex((c) => c.k === key);
    const col = colsNow(id, s)[at];
    if (!col || col.val) return [];
    const set = col.set;
    return [
      { key: "colname", label: "Rename column" },
      ...(col.opts ? [{ key: "colchoices", label: listOf(col.opts) === "stages" ? "Edit stages" : "Edit choices" }] : []),
      ...(set && at > 0 && KINDS.some((k) => k[0] === set.kind) ? [{ key: "colkind", label: "Change kind" }] : []),
      ...(set ? [{ key: "collabel", label: "Change label" }] : []),
      ...(set ? [{ key: "colreq", label: set.req ? "Make optional" : "Make required" }] : []),
      ...(set && set.mail !== null ? [{ key: "colmail", label: set.mail ? "Keep out of emails" : "Allow in emails" }] : []),
      ...(beside(id, s, key, -1) ? [{ key: "colleft", label: "Move left" }] : []),
      ...(beside(id, s, key, 1) ? [{ key: "colright", label: "Move right" }] : []),
      ...(at > 0 ? [{ key: "colgone", label: "Remove column" }] : []),
    ];
  }

  /** A hidden column has no header left to bring it back from, so the table says so above itself. */
  const hiddenLine = (s: TState): string => {
    const h = s.hidden ?? [];
    if (!h.length) return "";
    const said = h.length === 1 ? `${h[0]!.t} is hidden.` : `Hidden: ${h.map((x) => x.t).join(", ")}.`;
    return `<div class="dt-fxs"><span class="dt-fxl">${E(said)}</span><button data-a="colshow">Show</button></div>`;
  };

  const askLine = (s: TState): string => {
    const a = s.colAsk;
    if (!a) return "";
    const no = '<button data-a="colno">Cancel</button>';
    if (a.what === "name")
      return `<div class="dt-fxs"><span class="dt-fxl">Rename ${E(a.t)}</span><span><input class="dt-nci" data-a="colin" value="${E(a.value)}" aria-label="New name of the column" autocomplete="off" spellcheck="false"></span><button data-a="colok">Rename</button>${no}</div>`;
    if (a.what === "label") {
      const options = LABELS.map((l) => `<option value="${l}"${l === a.to ? " selected" : ""}>${l[0]!.toUpperCase()}${l.slice(1)}</option>`).join("");
      return `<div class="dt-fxs"><span class="dt-fxl">Label of ${E(a.t)}</span><span><select class="dt-ncty" data-a="collabel" aria-label="Privacy label of the column">${options}</select></span><button data-a="colok">Change</button>${no}</div>`;
    }
    if (a.what === "choices") {
      const word = a.word;
      const inputs = a.titles.map((t, i) => `<input class="dt-nci" data-a="colch" data-i="${i}" value="${E(t)}" aria-label="Name of ${word} ${i + 1}" autocomplete="off" spellcheck="false">`).join("");
      const add = `<input class="dt-ncch" data-a="colchadd" value="${E(a.added)}" placeholder="Add ${word}s, with commas between" aria-label="${word === "stage" ? "Stages" : "Choices"} to add" autocomplete="off" spellcheck="false">`;
      return `<div class="dt-fxs dt-fxch"><span class="dt-fxl">${word === "stage" ? "Stages" : "Choices"} of ${E(a.t)}</span><span>${inputs}${add}${a.why ? `<span class="dt-err" role="alert">${E(a.why)}</span>` : ""}</span><button data-a="colok">Save</button>${no}</div>`;
    }
    if (a.what === "kind") {
      if (a.token) return `<div class="dt-fxs"><span class="dt-fxl">Change ${E(a.t)} to ${E(kindName(a.to))}?</span><span>${E(values(a.lost))} ${a.lost === 1 ? "does" : "do"} not fit and will be cleared.</span><button data-a="colok">Change</button>${no}</div>`;
      const options = KINDS.map(([k, t]) => `<option value="${k}"${k === a.to ? " selected" : ""}>${t}</option>`).join("");
      return `<div class="dt-fxs"><span class="dt-fxl">Change the kind of ${E(a.t)}</span><span><select class="dt-ncty" data-a="colkind" aria-label="New kind of the column">${options}</select></span><button data-a="colok">Change</button>${no}</div>`;
    }
    return `<div class="dt-fxs"><span class="dt-fxl">Remove ${E(a.t)}?</span><span>${E(values(a.rows))} ${a.rows === 1 ? "goes" : "go"} to Trash for 30 days. You can undo it right after.</span><button data-a="colok">Remove</button>${no}</div>`;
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
    if (what === "colchoices" && col.opts) {
      s.colAsk = { what: "choices", k: key, t: col.t, titles: choiceEntries(col.opts).map((c) => c.title), added: "", why: "", word: listOf(col.opts) === "stages" ? "stage" : "choice" };
      s.focusColName = true;
      return redraw();
    }
    if (what === "collabel") {
      s.colAsk = { what: "label", k: key, t: col.t, to: col.set?.label ?? "internal" };
      return redraw();
    }
    if (what === "colkind") {
      s.colAsk = { what: "kind", k: key, t: col.t, to: KINDS.find((k) => k[0] !== col.set?.kind)![0], lost: 0, token: "", confirm: [] };
      return redraw();
    }
    if (what === "colreq") return setRequired(id, s, col);
    if (what === "colmail") return setMail(id, s, col);
    if (what === "colleft" || what === "colright") return move(id, s, col, what === "colleft" ? -1 : 1);
    try {
      const got = (await V.ctx.data.act("data.column-check", { id, key })) as Check;
      if (got.why) s.note = { text: `${col.t} can not be removed. ${got.why}` };
      else s.colAsk = { what: "gone", k: key, t: col.t, rows: got.rows ?? 0, token: got.previewToken ?? "", confirm: got.confirm ?? [] };
    } catch (e) {
      s.note = { text: `${col.t} can not be removed. ${why(e)}`.trim() };
    }
    redraw();
  }

  /** One change with nothing to ask: say it happened, or the server's reason why not. */
  async function change(s: TState, send: () => Promise<unknown>, done: () => void, said: string, failed: string): Promise<void> {
    try {
      await send();
      done();
      s.note = { text: said };
    } catch (e) {
      s.note = { text: `${failed} ${why(e)}`.trim() };
    }
    redraw();
  }

  async function setRequired(id: string, s: TState, col: Col): Promise<void> {
    const set = col.set!;
    const on = !set.req;
    await change(s, () => V.ctx.data.act("data.column-required", { id, key: col.k, required: on }), () => (set.req = on),
      on ? `${col.t} must now be filled in.` : `${col.t} can now be left empty.`, `${col.t} was not changed.`);
  }

  async function setMail(id: string, s: TState, col: Col): Promise<void> {
    const set = col.set!;
    const on = !set.mail;
    await change(s, () => V.ctx.data.act("data.column-mail", { id, key: col.k, on }), () => (set.mail = on),
      on ? `${col.t} can now go in emails.` : `${col.t} is now kept out of emails.`, `${col.t} was not changed.`);
  }

  async function move(id: string, s: TState, col: Col, by: -1 | 1): Promise<void> {
    const t = Z.TABLES[id];
    const other = beside(id, s, col.k, by);
    if (!t?.order || !other) return;
    const order = t.order.filter((k) => k !== col.k);
    order.splice(order.indexOf(other) + (by > 0 ? 1 : 0), 0, col.k);
    await change(s, () => V.ctx.data.act("data.column-move", { id, order }), () => {
      t.order = order;
      const a = t.cols.findIndex((c) => c.k === col.k);
      const b = t.cols.findIndex((c) => c.k === other);
      if (a >= 0 && b >= 0) [t.cols[a], t.cols[b]] = [t.cols[b]!, t.cols[a]!];
    }, `Moved ${col.t} ${by > 0 ? "right" : "left"}.`, `${col.t} was not moved.`);
  }

  /** The first press asks the server what would be cleared. Nothing to clear changes it at once; otherwise it asks again. */
  async function retype(id: string, s: TState): Promise<void> {
    const a = s.colAsk;
    if (a?.what !== "kind") return;
    const failed = `${a.t} was not changed.`;
    let { token, confirm } = a;
    try {
      if (!token) {
        const got = (await V.ctx.data.act("data.column-kind-check", { id, key: a.k, kind: a.to })) as { previewToken: string; confirm: string[]; lost: number; why: string };
        if (got.why) throw { sentence: got.why };
        ({ previewToken: token, confirm } = got);
        if (got.lost > 0) {
          Object.assign(a, { token, confirm, lost: got.lost });
          return redraw();
        }
      }
      s.colAsk = null;
      await V.ctx.data.act("data.column-retype", { id, key: a.k, kind: a.to, previewToken: token, confirm });
    } catch (e) {
      s.colAsk = null;
      s.note = { text: `${failed} ${why(e)}`.trim() };
      return redraw();
    }
    // the values themselves changed, so the table is read again; the person keeps their view and sorting
    const now = await reread(id, s, `${a.t} is now ${kindName(a.to)}.`);
    for (const sp of Object.values(now.sp)) if (sp) sp.f = sp.f.filter((f) => f.k !== a.k);
    const set = Z.TABLES[id]?.cols.find((c) => c.k === a.k)?.set;
    if (set) set.kind = a.to;
    redraw();
  }

  async function reread(id: string, s: TState, text: string): Promise<TState> {
    delete Z.LOADED[id];
    await Z.f.loadTable(id);
    const now = Z.f.TS(id);
    Object.assign(now, { view: s.view, sp: s.sp, sort: s.sort, note: { text } });
    return now;
  }

  async function readGone(_o: Opts, id: string, s: TState): Promise<void> {
    try {
      const all = (await V.ctx.data.get("data.column-trash")) as NonNullable<TState["gone"]>;
      // a column whose kind was changed keeps its old values in the same place, but it was not removed
      const here = new Set(Z.TABLES[id]?.cols.map((c) => c.k));
      s.gone = all.filter((x) => x.id === id && !here.has(x.k));
    } catch {
      // somebody who may not see what was removed gets the box without the list
      s.gone = [];
    }
    try {
      s.changes = (await V.ctx.data.get("data.type-changes", { id })) as NonNullable<TState["changes"]>;
    } catch {
      s.changes = [];
    }
    if (s.newcol == null || (!s.gone.length && !s.changes?.length)) return;
    s.focusNc = true;
    redraw();
  }

  function goneHtml(s: TState): string {
    const when = (at: number): string => dateIn(at, currentZones().space, V.ctx.now());
    const lately = s.changes?.length ? `<span class="dt-nch">Recent changes</span>${s.changes.map((c) => `<span class="dt-nch">${E(c.text)} · ${when(c.at)}</span>`).join("")}` : "";
    if (!s.gone?.length) return lately;
    const rows = s.gone.map((g) => `<span class="dt-nch">${E(g.t)} · ${g.rows === 1 ? "1 value" : `${g.rows} values`} <button class="dt-lk" data-a="ncback" data-k="${E(g.k)}">Bring back</button></span>`).join("");
    return `<span class="dt-nch">Removed columns</span>${rows}${lately}`;
  }

  async function bringBack(_o: Opts, id: string, s: TState, key: string): Promise<void> {
    const was = s.gone?.find((g) => g.k === key);
    if (!was) return;
    s.newcol = null;
    s.gone = [];
    s.note = { text: `Bringing back ${was.t}…` };
    redraw();
    try {
      await V.ctx.data.act("data.column-restore", { id, key });
    } catch (e) {
      s.note = { text: `${was.t} did not come back. ${why(e)}`.trim() };
      return redraw();
    }
    await reread(id, s, `Brought back the column ${was.t}.`);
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

  async function saveChoices(id: string, s: TState): Promise<void> {
    const a = s.colAsk;
    if (a?.what !== "choices") return;
    const col = colsNow(id, s).find((c) => c.k === a.k);
    if (!col?.opts) return;
    const next = withChoices(col.opts, a.titles, a.added);
    if ("why" in next) {
      a.why = next.why;
      return redraw();
    }
    s.colAsk = null;
    try {
      await V.ctx.data.act("data.column-choices", { id, key: a.k, options: next.options });
      col.opts = next.options;
      col.choices = choicesIn(next.options);
      s.note = { text: `Saved the ${listOf(next.options)} of ${a.t}.` };
    } catch (e) {
      s.note = { text: `The ${listOf(next.options)} of ${a.t} were not saved. ${why(e)}`.trim() };
    }
    redraw();
  }

  async function saveLabel(id: string, s: TState): Promise<void> {
    const a = s.colAsk;
    if (a?.what !== "label") return;
    s.colAsk = null;
    const set = colsNow(id, s).find((c) => c.k === a.k)?.set;
    const hidden = a.to === "confidential" || a.to === "restricted";
    try {
      // the server refuses a private label on a column that can go in emails
      const emailed = hidden && set?.mail === true;
      if (emailed) {
        await V.ctx.data.act("data.column-mail", { id, key: a.k, on: false });
        set.mail = false;
      }
      await V.ctx.data.act("data.column-label", { id, key: a.k, label: a.to });
      if (set) {
        set.label = a.to;
        if (hidden) set.mail = null;
      }
      s.note = { text: `${a.t} is now ${a.to}${emailed ? ", and is kept out of emails" : ""}.` };
    } catch (e) {
      s.note = { text: `The label of ${a.t} was not changed. ${why(e)}`.trim() };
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
    if (a === "colshow") s.hidden = [];
    else if (a === "colno") s.colAsk = null;
    else if (a === "colback") void bringColumnBack(id, s);
    else if (s.colAsk?.what === "name") void rename(id, s);
    else if (s.colAsk?.what === "choices") void saveChoices(id, s);
    else if (s.colAsk?.what === "label") void saveLabel(id, s);
    else if (s.colAsk?.what === "kind") void retype(id, s);
    else void remove(id, s);
  }

  Object.assign(Z.f, { columnItems, askLine, columnMenu, columnPress, readGone, bringBack, goneHtml, hiddenLine });
}
