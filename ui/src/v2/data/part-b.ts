// The data surface, part B: see index.ts. Its functions share one Scope per mount and reach the other parts through Scope.f.
import { colOf } from "./field-cols.ts";
import { columnKey } from "./writes.ts";
import { NO_TABLE, type Scope } from "./scope.ts";
import type { Fns } from "./fns.ts";
import type { Col, DRow, HistEntry, Op, Opts, Pos, TState, Table, UndoRec } from "./types.ts";
import { CHEV, E, LINKI, NAMES, PLUS, TICK, UP, face, fdate, nf } from "./format.ts";
import type { AgentEdit, Cell, Row } from "./queries.ts";
import { choicesFrom, CURRENCIES, NEW_KINDS } from "./field-cols.ts";
import { picksOf } from "./row-values.ts";

export function installB(Z: Scope): void {
  const { TABLES } = Z;
  const V = Z.v;
  const TB = (id: string): Table => TABLES[id] ?? NO_TABLE;
  const colsOf: Fns["colsOf"] = (...a) => Z.f.colsOf(...a);
  const TS: Fns["TS"] = (...a) => Z.f.TS(...a);
  const SP: Fns["SP"] = (...a) => Z.f.SP(...a);
  const isTableKind: Fns["isTableKind"] = (...a) => Z.f.isTableKind(...a);
  const cell: Fns["cell"] = (...a) => Z.f.cell(...a);
  const view: Fns["view"] = (...a) => Z.f.view(...a);
  const aggOf: Fns["aggOf"] = (...a) => Z.f.aggOf(...a);
  const NOUN1: Fns["NOUN1"] = (...a) => Z.f.NOUN1(...a);
  const word: Fns["word"] = (...a) => Z.f.word(...a);
  const head: Fns["head"] = (...a) => Z.f.head(...a);
  const downBanner: Fns["downBanner"] = (...a) => Z.f.downBanner(...a);
  const where: Fns["where"] = (...a) => Z.f.where(...a);
  const toolbar: Fns["toolbar"] = (...a) => Z.f.toolbar(...a);
  const viewLine: Fns["viewLine"] = (...a) => Z.f.viewLine(...a);
  const srcLine: Fns["srcLine"] = (...a) => Z.f.srcLine(...a);
  const lockMsg: Fns["lockMsg"] = (...a) => Z.f.lockMsg(...a);
  const nameOf: Fns["nameOf"] = (...a) => Z.f.nameOf(...a);
  const UNIT: Fns["UNIT"] = (...a) => Z.f.UNIT(...a);
  const curText: Fns["curText"] = (...a) => Z.f.curText(...a);
  const saveText: Fns["saveText"] = (...a) => Z.f.saveText(...a);
  const resolve: Fns["resolve"] = (...a) => Z.f.resolve(...a);
  const firstId: Fns["firstId"] = (...a) => Z.f.firstId(...a);
  const render: Fns["render"] = (...a) => Z.f.render(...a);
  const tableSpec: Fns["tableSpec"] = (...a) => Z.f.tableSpec(...a);
  const act: Fns["act"] = (...a) => Z.f.act(...a);
  const LIVE = Z.f.LIVE;
  const CUSTOM = Z.f.CUSTOM;
const posOf = (s: TState, i: number) => s.order.indexOf(i);
const blkMulti = (s: TState) => !!(s.blk && (s.blk.r1 > s.blk.r0 || s.blk.c1 > s.blk.c0));
function setBlock(s: TState, a: Pos, b: Pos): void { s.blk = { r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r), c0: Math.min(a.c, b.c), c1: Math.max(a.c, b.c) }; }
function ensureHist(s: TState, i: number, k: string, old: Cell): HistEntry[] { const key = i + ':' + k; if (!s.hist[key]) s.hist[key] = [{ v: old, by: 'src', at: 'Before today' }]; return s.hist[key]; }
function applyOps(o: Opts, id: string, s: TState, ops: Op[], what: string, extra?: Partial<UndoRec>): void {
  s.clash = null;
  ops.forEach((p) => { const r = s.rows[p.i]; if (!r) return; const h = ensureHist(s, p.i, p.k, p.old); r[p.k] = p.v; h.push({ v: p.v, by: 'jordan', at: 'Just now' }); delete s.ag[p.i + ':' + p.k]; });
  s.fsave = { text: (what ? what + ' ' : '') + saveText(id, s), undo: Object.assign({ ops: ops.map((p) => ({ i: p.i, k: p.k, old: p.old })) }, extra || {}) };
  const o0 = ops[0]; if (ops.length) act(o, ops.length === 1 && o0 ? { type: 'edit-cell', id, row: o0.i, key: o0.k, value: o0.v } : { type: 'edit-cells', id, cells: ops.map((p) => ({ row: p.i, key: p.k, value: p.v })) });
}
/** What Undo can really take back. A row or a column that was added to a company's own table is already saved there, so no Undo is offered for it. */
const undoOf = (id: string, s: TState): UndoRec | null => { const u = s.fsave?.undo; return u && (TB(id).drawn || (u.ops?.length && !u.added?.length && !u.col)) ? u : null; };
function undoLast(o: Opts, id: string, s: TState) {
  const u = undoOf(id, s); if (!u) return;
  (u.ops || []).forEach((p) => { const pr = s.rows[p.i]; if (pr) pr[p.k] = p.old; const h = s.hist[p.i + ':' + p.k]; if (h && h.length > 1) h.pop(); });
  (u.added || []).slice().sort((a, b) => b - a).forEach((i) => { if (i === s.rows.length - 1) s.rows.pop(); s.fresh.delete(i); });
  if (u.col) { Object.keys(s.sp).forEach((v) => { const sv = s.sp[v]; if (sv) sv.x = sv.x.filter((x) => x !== u.col); }); delete CUSTOM[u.col]; }
  s.fsave = null; s.clash = null; s.cur = null; s.blk = null;
  if (u.ops?.length) act(o, { type: 'edit-cells', id, cells: u.ops.map((p) => ({ row: p.i, key: p.k, value: p.old ?? null })) });
  render(o);
}
function startEdit(o: Opts, id: string, s: TState, i: number, ci: number, seed: string | null): boolean {
  const cols = s.cols || colsOf(id, SP(s)), c = cols[ci]; if (!c) return false;
  if (lockMsg(id, c)) { s.cur = { i, c: ci }; return false; }
  const r = s.rows[i]; if (!r) return false; const cur = curText(c, r);
  s.edit = { i, k: c.k, c: ci, val: seed != null ? seed : cur, orig: cur, typed: seed != null, dd: null, err: '', t0: s.tick, fill: blkMulti(s) };
  s.cur = { i, c: ci }; s.histOpen = null; s.focusEd = true; return true;
}
function cancelEdit(s: TState) {
  const e = s.edit; if (!e) return; s.edit = null;
  if (s.pend && s.pend.i === e.i && s.pend.k === e.k) { const pr = s.rows[e.i]; if (pr) pr[e.k] = s.pend.v; s.pend = null; }
}
function commitEdit(o: Opts, id: string, s: TState, opt: { silent?: boolean }): boolean {
  const e = s.edit; if (!e) return true;
  const c = colsOf(id, SP(s)).find((x) => x.k === e.k); if (!c) { s.edit = null; return true; }
  const res = resolve(id, s, c, e.val, e);
  if (!res.ok) { if (opt && opt.silent) { cancelEdit(s); return true; } e.err = res.msg; return false; }
  const r = s.rows[e.i]; if (!r) { s.edit = null; return true; } const old = r[e.k];
  if (e.fill && s.blk && blkMulti(s)) {
    const b = s.blk, cols = s.cols || colsOf(id, SP(s)), ops = []; let skipped = 0;
    for (let p = b.r0; p <= b.r1; p++) for (let ci = b.c0; ci <= b.c1; ci++) {
      const col = cols[ci], i = s.order[p]; if (!col || i == null || lockMsg(id, col)) { skipped++; continue; }
      const rs = resolve(id, s, col, e.val, { typed: true, val: e.val, dd: e.dd, orig: '' }); if (!rs.ok) { skipped++; continue; }
      const was = s.rows[i]?.[col.k]; if (String(was) !== String(rs.v)) ops.push({ i, k: col.k, old: was, v: rs.v });
    }
    s.edit = null;
    const rowsN = b.r1 - b.r0 + 1, shown = cell(c, { [c.k]: res.v });
    s.fill = ops.length ? { ops, text: b.c0 === b.c1 ? `Set ${c.t} to ${shown} for ${nf(rowsN)} rows?` : `Set ${nf(ops.length)} cells to ${shown}?`, done: b.c0 === b.c1 ? `Set ${c.t} to ${shown} for ${nf(rowsN)} rows.` : `Set ${nf(ops.length)} cells to ${shown}.`, skipped } : null;
    return true;
  }
  s.edit = null;
  if (String(res.v) === String(old)) { if (s.pend && s.pend.i === e.i && s.pend.k === e.k) { r[e.k] = s.pend.v; s.pend = null; } return true; }
  applyOps(o, id, s, [{ i: e.i, k: e.k, old, v: res.v }], '');
  if (s.pend && s.pend.i === e.i && s.pend.k === e.k) { s.clash = { i: e.i, k: e.k, by: s.pend.by, t: c.t, name: nameOf(id, r) }; s.pend = null; }
  return true;
}
function finishEdit(o: Opts, id: string, s: TState, mv: string): void {
  const e = s.edit; if (!e) return;
  const card = e.card, i0 = e.i, ci0 = e.c, p0 = posOf(s, i0);
  const nextI = mv === 'down' && p0 >= 0 ? s.order[p0 + 1] : null;
  if (!commitEdit(o, id, s, {})) { s.focusEd = true; render(o); return; }
  if (!card && !s.fill) {
    let ci = ci0;
    if (mv === 'right' || mv === 'left') { const d = mv === 'right' ? 1 : -1; let n = ci0 + d; while (n >= 0 && n < (s.cols?.length ?? 0) && V.narrow && s.cols?.[n]?.lo) n += d; if (n >= 0 && n < (s.cols?.length ?? 0)) ci = n; }
    s.cur = { i: mv === 'down' && nextI != null ? nextI : i0, c: ci }; s.blk = null; s.anchor = null; s.focusCell = true;
  }
  if (s.fill) s.focusConf = true;
  render(o);
}
function newRowObj(id: string, s: TState, name: string): Row {
  const r: Row = TB(id).newRow?.(name) ?? { name }; colsOf(id, SP(s)).forEach((c) => { if (c.custom) r[c.k] = ''; }); return r;
}
function addRow(id: string, s: TState, name: string): number { const r = { ...newRowObj(id, s, name), _i: s.rows.length }; s.rows.push(r); const i = s.rows.length - 1; s.fresh.add(i); return i; }
function doPaste(o: Opts, id: string, s: TState, text: string, startR?: number | null, startC?: number | null): void {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((l) => l.split('\t')); if (!lines.length) return;
  const cols = s.cols || colsOf(id, SP(s)), c0 = startC != null ? startC : s.cur ? s.cur.c : 0, ops: Op[] = [], added: number[] = []; let skipped = 0;
  const r0 = startR === Infinity ? s.order.length : startR != null ? startR : s.cur ? posOf(s, s.cur.i) : 0;
  lines.forEach((cells, ri) => {
    let pos = r0 + ri, i = s.order[pos];
    if (i == null) { if (!TB(id).newRow) return; i = addRow(id, s, ''); s.order.push(i); added.push(i); }
    cells.forEach((txt, ci) => {
      const col = cols[c0 + ci]; if (!col || lockMsg(id, col)) { skipped++; return; }
      const res = resolve(id, s, col, txt, { typed: true, val: txt, dd: null, orig: '' }); if (!res.ok) { skipped++; return; }
      const was = s.rows[i]?.[col.k]; if (String(was) !== String(res.v)) ops.push({ i, k: col.k, old: was, v: res.v });
    });
  });
  const w = Math.max(...lines.map((l) => l.length)), lead = TB(id).cols[0]?.k;
  // a pasted row is made first, by its name; its other values wait for the id it gets
  added.forEach((i) => act(o, { type: 'add-row', id, row: i, name: String(ops.find((p) => p.i === i && p.k === lead)?.v ?? '') }));
  applyOps(o, id, s, ops, `Pasted ${nf(lines.length)} ${lines.length === 1 ? 'row' : 'rows'} by ${nf(w)} ${w === 1 ? 'column' : 'columns'}${skipped ? `, ${nf(skipped)} ${skipped === 1 ? 'value' : 'values'} did not fit and stayed as they were` : ''}.`, { added });
  s.cur = { i: s.order[r0] ?? (s.cur ? s.cur.i : 0), c: c0 }; s.anchor = null;
  setBlock(s, { r: r0, c: c0 }, { r: r0 + lines.length - 1, c: Math.min(cols.length - 1, c0 + w - 1) });
}
function agentEdit(id: string, d: AgentEdit): boolean {
  const s = TS(id), i = typeof d.row === 'number' ? d.row : s.rows.findIndex((x) => x.name === d.row); if (i < 0 || !s.rows[i]) return false;
  const k = d.key, r = s.rows[i], key = i + ':' + k;
  const h = ensureHist(s, i, k, r[k]); h.push({ v: d.value, by: d.by, at: d.at || 'Just now' });
  s.tick++; s.ag[key] = { by: d.by, at: d.at || 'just now', n: s.tick };
  if (s.edit && s.edit.i === i && s.edit.k === k) s.pend = { i, k, v: d.value, by: d.by }; else { r[k] = d.value; Z.f.gridExternal(id, i, k, d.value, d.by); }
  const o = LIVE[id]; if (o && o.el.isConnected) render(o);
  return true;
}
const whenWord = (at: string) => (/^(just now|today|yesterday)/i.test(at) ? at.toLowerCase() : at);
const hist = (id: string, r: DRow, x: Col) => ({ kind: 'ledger', id: 'hist-' + id + '-' + r._i + '-' + x.k });

/* one short word for the header menu */
function colSource(id: string, x: Col) {
  if (x.outside) return 'outside text';
  if (x.src) return x.src;
  if (x.val) return 'worked out here';
  if (!TB(id).drawn) return '';
  if (id === 'leads') return ({ stage: 'a loop', last: 'a loop', email: 'Findymail', name: 'Apollo', city: 'Apollo' } as Record<string, string>)[x.k] || 'typed';
  if (id === 'customers') return 'Google Sheets';
  if (id === 'deals') return 'HubSpot';
  if (id === 'invoices') return x.k === 'amount' ? 'Stripe' : 'the database';
  return 'typed';
}
const kindSelect = (now: string) => `<select class="dt-ncty" data-a="ncty" aria-label="Kind of column">${NEW_KINDS.map(([k, t]) => `<option value="${k}"${k === now ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
function newColHtml(id: string, s: TState) {
  if (TB(id).readonly || !isTableKind(s)) return '';
  return `<div class="dt-ncw${s.newcol != null ? ' open' : ''}">${s.newcol == null ? `<button class="dt-nc2" data-a="ncopen" aria-label="Add a column">${PLUS}</button>` : `<input class="dt-nci" data-a="ncin" value="${E(s.newcol)}" placeholder="Name the column" aria-label="Name the new column" autocomplete="off" spellcheck="false">${kindSelect(s.newtype || 'text')}${s.newtype === 'choice' || s.newtype === 'status' ? `<input class="dt-ncch" data-a="ncch" value="${E(s.newchoices ?? '')}" placeholder="${s.newtype === 'status' ? 'Stages in order, with commas between' : 'Choices, with commas between'}" aria-label="${s.newtype === 'status' ? 'The stages' : 'The choices'}" autocomplete="off" spellcheck="false">` : ''}${s.newtype === 'money' ? `<select class="dt-ncty" data-a="nccur" aria-label="Currency">${CURRENCIES.map((c) => `<option${c === (s.newcur || 'USD') ? ' selected' : ''}>${c}</option>`).join('')}</select>` : ''}${s.newtype === 'link' ? `<select class="dt-ncty" data-a="ncto" aria-label="The table it links to"><option value="">${s.newtables ? 'Pick a table' : 'Looking for your tables'}</option>${(s.newtables ?? []).map((t) => `<option value="${E(t.id)}"${t.id === s.newto ? ' selected' : ''}>${E(t.name)}</option>`).join('')}</select>` : ''}<span class="dt-nch">Return adds the column</span>${Z.f.goneHtml(s)}`}</div>`;
}
function footSave(id: string, s: TState) {
  let h = '';
  if (s.fsave) h += `<p class="dt-fs" role="status">${E(s.fsave.text)}${undoOf(id, s) ? ' <button class="dt-lk" data-a="fundo">Undo</button>' : ''}</p>`;
  if (s.clash) h += `<p class="dt-fs" role="status">You and ${E(NAMES[s.clash.by])} both changed ${E(s.clash.t)} for ${E(s.clash.name)}. Yours is kept. <button class="dt-lk" data-a="fhers">See hers</button></p>`;
  return h ? `<div class="dt-fsw">${h}</div>` : '';
}
function confBar(s: TState) {
  if (!s.fill) return '';
  return `<div data-closes class="dt-conf" role="alertdialog" aria-label="Confirm"><span>${E(s.fill.text)}${s.fill.skipped ? ` <i>${nf(s.fill.skipped)} cannot take it and stay as they are.</i>` : ''}</span><button class="dt-main sm" data-a="fillok">Set</button><button class="dt-bc" data-shut data-a="fillno">Cancel</button></div>`;
}
function cardHtml(id: string, s: TState, r: DRow, big: boolean) {
  const c = TB(id), ce = c.cardEdit, ed = s.edit && s.edit.card && s.edit.i === r._i, col = ce ? c.cols.find((x) => x.k === ce) : undefined;
  let line: string;
  if (ed && col && s.edit) { const un = UNIT(col); line = `<span class="dt-ce"><input class="dt-ed" data-a="ed" data-i="${r._i}" data-k="${ce}" data-c="-1" value="${E(s.edit.val)}" aria-label="${E(col.t)}" autocomplete="off" spellcheck="false">${un ? `<span class="dt-un suf">${E(un[1])}</span>` : ''}</span>${s.edit.err ? `<span class="dt-err" role="alert">${E(s.edit.err)}</span>` : `<span class="dt-ln2">${E(c.line(r))}</span>`}`; }
  else line = ce ? `<button class="dt-cl" data-a="cedit" data-i="${r._i}">${E(c.line(r))}</button>` : `<span class="dt-cl">${E(c.line(r))}</span>`;
  return `<div class="dt-card${big ? ' big' : ''}${ed ? ' ed' : ''}" draggable="${!big && c.board ? 'true' : 'false'}" data-i="${r._i}"><button class="dt-cn" data-a="pick" data-n="${E(nameOf(id, r))}">${E(nameOf(id, r))}</button>${line}</div>`;
}
function addColumn(o: Opts, id: string, s: TState, name: string): void {
  const t = name.trim(); if (!t) return;
  const kind = s.newtype || 'text', choices = kind === 'choice' || kind === 'status' ? choicesFrom(s.newchoices ?? '') : undefined;
  if (choices && !choices.length) return;
  const to = kind === 'link' ? s.newto : undefined;
  if (kind === 'link' && !to) return;
  const currency = kind === 'money' ? s.newcur || 'USD' : undefined;
  const key = columnKey(t, colsOf(id, SP(s)).map((c) => c.k)); const made = { ...colOf({ key, type: to ? 'relation' : kind, title: t, ...(choices ? { options: kind === 'status' ? { stages: choices } : { choices } } : currency ? { options: { currency } } : to ? { options: { target: to } } : {}) }, false), w: '124px', custom: 1 as const }; CUSTOM[key] = made;
  // the records it can take are read after: the column is there at once
  if (to) void Z.f.pointedAt(to).then((names) => { Object.assign(made, { pick: picksOf(names) }); render(o); });
  s.rows.forEach((r) => { r[key] = ''; }); tableSpec(s).x.push(key); s.newcol = null;
  s.fsave = { text: `Added the column ${t}. Type in it like any other. ${saveText(id, s)}`, undo: { col: key } };
  act(o, { type: 'add-column', id, key, name: t, kind, ...(choices ? { choices } : {}), ...(currency ? { currency } : {}), ...(to ? { to, inverse: columnKey(`${id} ${t}`, [key]).slice(0, 63), inverseTitle: TB(id).name ?? id } : {}), agent: 'jordan' });
}

const effCols = (id: string, s: TState) => { const sp = SP(s), hasX = sp.x.length; return colsOf(id, sp).filter((x) => !(V.mid && ((hasX && x.lo3) || x.lo4))).map((x) => (hasX && V.narrow && x.lo2 ? Object.assign({}, x, { lo: 1 }) : x)).filter((x) => !(V.narrow && x.lo)); };
function tableHtml(id: string, s: TState, rows: DRow[]) {
  const c = TB(id), sp = SP(s);
  s.cols = effCols(id, s);
  const xf = s.fx && s.cols.find((x) => x.k === s.fx && x.val);
  const fxs = xf ? `<div class="dt-fxs"><span class="dt-fxl">${face(xf.by ?? '', 18, 'resting')}</span><span><b>${E(xf.t)}.</b> ${E(xf.formula)} Made by ${NAMES[xf.by ?? '']}, 1 min ago.</span><button data-a="fxdrop" data-k="${xf.k}">Remove column</button></div>` : '';
  const n = rows.length;
  const frN = s.fresh.size && !sp.g ? rows.filter((r) => s.fresh.has(r._i)).length : 0;
  const more = !sp.g && n - frN > s.shown ? `<button data-a="more">Show ${Math.min(40, n - s.shown)} more</button>` : '';
  const tc = colsOf(id, sp).find((x) => x.k === s.tot[1]) || colsOf(id, sp).find((x) => x.num);
  const fn = s.tot[0];
  const tot = n ? `<span class="dt-tot">${word(s, 'agg', 0, fn === 'count' ? 'Count' : fn === 'sum' ? 'Sum' : 'Average', 'q')}${fn === 'count' ? '' : ' of ' + word(s, 'aggc', 0, E(tc?.t ?? ''), 'q')}<b>${fn === 'count' || !tc ? nf(n) : aggOf(id, s, rows, tc)}</b></span>` : '';
  const cnt = sp.f.length || s.find.trim() ? `${nf(n)} of ${nf(s.rows.length)} ${NOUN1(c, n)}` : `${nf(sp.g ? n : Math.min(s.shown, n - frN) + frN)} of ${nf(s.rows.length)} ${NOUN1(c, s.rows.length)}`;
  return `<div class="dt-tbl${s.sel.size ? ' has-sel' : ''}">${Z.f.hiddenLine(s)}${Z.f.askLine(s)}${fxs}<div class="dt-ncrow">${newColHtml(id, s)}</div>${Z.f.slot()}</div>
  ${footSave(id, s)}<div class="dt-foot"><span class="dt-cnt">${cnt}</span><span class="dt-more">${more}</span>${tot}</div>`;
}

function boardHtml(id: string, s: TState, rows: DRow[]) {
  const c = TB(id), key = c.board === 'plan' ? 'plan' : 'stage';
  return `<div class="dt-board">${(c.lanes ?? []).map((ln) => {
    const rs = rows.filter((r) => r[key] === ln);
    return `<section class="dt-lane" data-lane="${E(ln)}" data-key="${key}"><h3>${E(ln)}<span>${nf(rs.length)}</span></h3>${rs.slice(0, 6).map((r) => cardHtml(id, s, r, false)).join('')}${rs.length > 6 ? `<button class="dt-lm" data-a="lane" data-n="${E(ln)}">and ${nf(rs.length - 6)} more</button>` : ''}</section>`;
  }).join('')}</div>${footSave(id, s)}<div class="dt-foot"><span class="dt-cnt">${nf(rows.length)} of ${nf(s.rows.length)} ${NOUN1(c, rows.length)}</span></div>`;
}

function noteCards(id: string, s: TState, rows: DRow[]) {
  const c = TB(id);
  return `<div class="dt-notes">${rows.map((r) => `<article class="dt-nc"><h3>${E(r.name)}</h3>${r.text ? `<p>${E(r.text)}</p>` : ''}${r.link ? `<button class="dt-nl" data-a="nlink" data-n="${E(r.link)}">${LINKI}<b>${E(r.link)}</b><span>${E(r.host)}</span></button>` : ''}<footer>${r.agent ? `<button class="dt-no" data-a="norig" data-k="${r.agent}">${E(r.from)}</button>` : `<span>${E(r.from)}</span>`}<time>${fdate(String(r.added))}</time></footer></article>`).join('')}</div>${rows.length ? '' : '<p class="dt-none">Nothing matches. Try a shorter word.</p>'}<div class="dt-foot"><span class="dt-cnt">${nf(rows.length)} of ${nf(s.rows.length)} ${NOUN1(c, s.rows.length)}</span></div>`;
}
function cardsHtml(id: string, s: TState, rows: DRow[]) {
  const c = TB(id);
  if (c.notes) return noteCards(id, s, rows);
  return `<div class="dt-cards">${rows.slice(0, s.shown).map((r) => cardHtml(id, s, r, true)).join('')}</div>${footSave(id, s)}<div class="dt-foot"><span class="dt-cnt">${nf(Math.min(s.shown, rows.length))} of ${nf(s.rows.length)} ${NOUN1(c, s.rows.length)}</span><span class="dt-more">${rows.length > s.shown ? `<button data-a="more">Show ${Math.min(40, rows.length - s.shown)} more</button>` : ''}</span></div>`;
}

function savedLine(id: string, s: TState) {
  if (!s.saved) return '';
  return `<p class="dt-saved" role="status">${TICK}<span>${E(s.saved)}</span>${s.undo ? '<button class="dt-lk" data-a="undo">Undo</button>' : ''}</p>`;
}

function bulkBar(id: string, s: TState) {
  const c = TB(id), n = s.sel.size; if (!n) return '';
  const ask = V.ctx.askAgent ? `<input data-a="bulk" type="text" value="${E(s.bdraft)}" placeholder="Tell an agent what to do with these" aria-label="Tell an agent what to do with the selected ${E(c.noun)}"><button class="dt-go on" data-a="bsend" aria-label="Ask">${UP}</button>` : '';
  return `<div class="dt-bulk" role="region" aria-label="Selected rows"><span class="dt-bn"><b>${nf(n)}</b> selected</span>${s.askDel ? "" : ask}${Z.f.pickedButtons(id, s)}${s.askDel ? "" : '<button class="dt-bc" data-a="bclear">Clear</button>'}</div>`;
}

function heldPanel(s: TState) {
  if (!s.held) return '';
  return `<section class="dt-held"><h2>Held back this week</h2>${V.HELD.map((h, i) => {
    const op = s.heldOpen === i;
    return `<div class="dt-hrow"><button class="dt-hh" data-a="hopen" data-i="${i}" aria-expanded="${op}">${face(h.by, 24, 'resting')}<span class="dt-lt"><b>${E(h.send)} to ${E(h.who)}, ${E(h.co)}</b><span>${E(h.when)}. Held before it was sent.</span></span>${CHEV}</button>${op ? `<div class="dt-hx"><p><b>Stopped by.</b> ${E(h.who)} is on the Do not contact list: ${E(h.why.toLowerCase())} on ${E(h.since)}. ${E(h.how)}</p><p><b>Rule.</b> ${E(h.rule)}</p><p>Nothing was sent. ${NAMES[h.by]} was told and went on to the next person.</p><div class="dt-exa"><button class="dt-sec sm" data-a="hperson" data-n="${E(h.who)}">See ${E(h.who.split(' ')[0])} on the list</button><button class="dt-sec sm" data-a="hgoal">Open the goal</button></div></div>` : ''}</div>`;
  }).join('')}</section>`;
}
function addField(id: string, s: TState) {
  const c = TB(id); if (!c.addPh) return '';
  return `<div class="dt-fld dt-addf${s.addd ? ' has' : ''}"><input data-a="dadd" type="text" value="${E(s.addd)}" placeholder="${E(V.narrow ? c.addShort : c.addPh)}" aria-label="${E(c.addShort)}"><button class="dt-go" data-a="dsend" aria-label="Add">${UP}</button></div>`;
}
function tableView(o: Opts) {
  const id = TB(o.id) ? o.id : firstId(), s = TS(id), sp = SP(s), rows = view(id, s);
  V.MENU_CTX = { id, sp };
  const body = s.view === 'board' && TB(id).board ? boardHtml(id, s, rows) : s.view === 'cards' ? cardsHtml(id, s, rows) : tableHtml(id, s, rows);
  return `<div class="dt-pane">${head(id, s, o)}${heldPanel(s)}${addField(id, s)}${downBanner(id, s)}${toolbar(id, s)}${where(id, s)}${isTableKind(s) ? srcLine(id, s, sp) : ''}${viewLine(id, s, sp, rows.length)}${s.note ? Z.f.jobLine(s) : savedLine(id, s)}${confBar(s)}
  <div class="dt-body">${body}</div>${bulkBar(id, s)}</div>`;
}
  Object.assign(Z.f, { posOf, blkMulti, setBlock, ensureHist, applyOps, undoLast, startEdit, cancelEdit, commitEdit, finishEdit, newRowObj, addRow, doPaste, agentEdit, whenWord, hist, colSource, newColHtml, footSave, confBar, cardHtml, addColumn, effCols, tableHtml, boardHtml, noteCards, cardsHtml, savedLine, bulkBar, heldPanel, addField, tableView });
}
