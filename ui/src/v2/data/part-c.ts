// The data surface, part C: see index.ts. Its functions share one Scope per mount and reach the other parts through Scope.f.
import { COLUMN_PRESSES } from "./column-jobs.ts";
import { JOB_PRESSES } from "./jobs.ts";
import { CastName } from '../cast.ts';
import { NO_TABLE, type Scope } from "./scope.ts";
import type { Fns } from "./fns.ts";
import type { DataAct, Opts, Sp, TState, Table } from "./types.ts";
import { CANT, CHEV, E, TICK, face, nf, scan } from "./format.ts";

export function installC(Z: Scope): void {
  const { TABLES, CHG } = Z;
  const V = Z.v;
  const TB = (id: string): Table => TABLES[id] ?? NO_TABLE;
  const { offs } = Z;
  const chgLine: Fns["chgLine"] = (...a) => Z.f.chgLine(...a);
  const changesHtml: Fns["changesHtml"] = (...a) => Z.f.changesHtml(...a);
  const nameOf: Fns["nameOf"] = (...a) => Z.f.nameOf(...a);
  const colsOf: Fns["colsOf"] = (...a) => Z.f.colsOf(...a);
  const defClause: Fns["defClause"] = (...a) => Z.f.defClause(...a);
  const TS: Fns["TS"] = (...a) => Z.f.TS(...a);
  const SP: Fns["SP"] = (...a) => Z.f.SP(...a);
  const isTableKind: Fns["isTableKind"] = (...a) => Z.f.isTableKind(...a);
  const view: Fns["view"] = (...a) => Z.f.view(...a);
  const kindOf: Fns["kindOf"] = (...a) => Z.f.kindOf(...a);
  const lockMsg: Fns["lockMsg"] = (...a) => Z.f.lockMsg(...a);
  const saveText: Fns["saveText"] = (...a) => Z.f.saveText(...a);
  const optionsOf: Fns["optionsOf"] = (...a) => Z.f.optionsOf(...a);
  const hiOf: Fns["hiOf"] = (...a) => Z.f.hiOf(...a);
  const resolve: Fns["resolve"] = (...a) => Z.f.resolve(...a);
  const firstId: Fns["firstId"] = (...a) => Z.f.firstId(...a);
  const applyOps: Fns["applyOps"] = (...a) => Z.f.applyOps(...a);
  const undoLast: Fns["undoLast"] = (...a) => Z.f.undoLast(...a);
  const cancelEdit: Fns["cancelEdit"] = (...a) => Z.f.cancelEdit(...a);
  const commitEdit: Fns["commitEdit"] = (...a) => Z.f.commitEdit(...a);
  const finishEdit: Fns["finishEdit"] = (...a) => Z.f.finishEdit(...a);
  const addRow: Fns["addRow"] = (...a) => Z.f.addRow(...a);
  const doPaste: Fns["doPaste"] = (...a) => Z.f.doPaste(...a);
  const addColumn: Fns["addColumn"] = (...a) => Z.f.addColumn(...a);
  const tableView: Fns["tableView"] = (...a) => Z.f.tableView(...a);
  const askFind: Fns["askFind"] = (...a) => Z.f.askFind(...a);
  const addEntry: Fns["addEntry"] = (...a) => Z.f.addEntry(...a);
  const saveView: Fns["saveView"] = (...a) => Z.f.saveView(...a);
  const bulkSend = (...a: Parameters<Fns["bulkSend"]>): void => void Z.f.bulkSend(...a);
  const act: Fns["act"] = (...a) => Z.f.act(...a);
  const claim: Fns["claim"] = (...a) => Z.f.claim(...a);
  const opening = (o: Opts, s: TState, a: DataAct, words: string): void => claim(o, a, () => { s.saved = words; s.undo = null; }, () => { s.saved = CANT; s.undo = null; });
  const askSource: Fns["askSource"] = (...a) => Z.f.askSource(...a);
  const ST = Z.f.ST;
/* ---------- tables ---------- */
function tablesView(o: Opts) {
  return `<div class="dt-pane">
  
  <section class="dt-list"><div class="dt-lh"><span>Table</span><span class="dt-lw">${V.LIST.some((x) => x.where) ? 'Lives in' : ''}</span><span class="dt-ln">Rows</span><span class="dt-lu">${V.LIST.some((x) => x.users.length) ? 'Used by' : ''}</span><span class="dt-ls">${V.LIST.some((x) => x.st) ? 'State' : ''}</span></div>
  ${V.LIST.map((x) => `<button class="dt-lr" data-a="row" data-k="${x.id}"><span class="dt-lt"><b>${E(x.name)}</b><span>${E(x.where)}</span></span><span class="dt-lw">${E(x.where)}</span><span class="dt-ln">${ST.t[x.id] ? nf(ST.t[x.id]?.rows.length ?? 0) : x.rows}</span><span class="dt-lu">${x.users.map((u) => face(u, 22, 'resting')).join('')}</span><span class="dt-ls${x.warn ? ' warn' : ''}">${E(x.st)}</span>${CHEV}</button>`).join('')}</section>
  </div>`;
}

/* ---------- mounts ---------- */
function mountsView(o: Opts) {
  const t = ST.mounts;
  return `<div class="dt-pane">
  
  <section class="dt-askw">
  <p class="dt-note"><button class="dt-lk" data-a="vault">Sign in to a drive</button></p></section>
  <section class="dt-list dt-mounts">${V.MOUNTS.map((m, i) => `<div class="dt-mw"><div class="dt-mr"><span class="dt-lt"><b>${E(m.name)}</b><span>${E(m.what)}</span></span><span class="dt-ls">${E(m.st)}</span><button class="dt-sec sm" data-a="mopen" data-k="${i}">Open</button></div>${CHG[i] ? `<div class="dt-ch"><button class="dt-wd q" data-a="chg" data-i="${i}" aria-expanded="${t.chg === i}">${chgLine(i)}</button></div>${t.chg === i ? changesHtml(i) : ''}` : ''}</div>`).join('')}</section>
  </div>`;
}

/* ---------- mount ---------- */
function render(o: Opts) {
  const el = o.el, top = el.scrollTop;
  const act = document.activeElement as HTMLInputElement | null, keep = act && el.contains(act) && act.dataset.a ? { a: act.dataset.a, i: act.dataset.i, k: act.dataset.k, p: act.selectionStart } : null;
  const ts = o.view === 'table' ? TS(tidOf(o)) : null;
  const vw = visW(el); V.narrow = !!(vw && vw < 560); V.mid = !V.narrow && !!(vw && vw < 960);
  el.dataset.ready = "1"; (Array.from(el.classList) as string[]).forEach((c) => { if (c.startsWith("v-")) el.classList.remove(c); }); el.classList.add("v2-data", `v-${o.view}`); el.classList.toggle("dark", o.theme === "dark"); el.dataset["theme"] = o.theme; el.classList.toggle("still", !!o.stillTok);
  const gf = Z.f.hadFocus();
  el.innerHTML = o.view === 'mounts' ? mountsView(o) : o.view === 'table' ? tableView(o) : tablesView(o); // standard-ok: every value in these views is escaped with E() where the markup is built
  Z.f.mountGrid(o, gf); scan(el); el.scrollTop = top;
  if (ts && ts.prov) askSource(o, tidOf(o), ts);
  if (keep) {
    const q = el.querySelector<HTMLInputElement>(`[data-a="${keep.a}"]${keep.i != null ? `[data-i="${keep.i}"]` : ''}${keep.k != null ? `[data-k="${keep.k}"]` : ''}`);
    if (q && q.focus) { q.focus({ preventScroll: true }); if (/^(text|search|url|tel|password)$/.test(q.type)) q.setSelectionRange(keep.p, keep.p); }
  }
  if (ts && ts.cur && !ts.edit) {
    const key = ts.cur.i + ':' + ts.cur.c + ':' + (ts.prov ? 1 : 0);
    if (ts._sv !== key) { ts._sv = key; const cc = el.querySelector<HTMLInputElement>('.dt-td.cur'); if (cc) revealV(el, cc); }
  }
  if (o.view === 'table') fitPops(el);
  if (ts) {
    if (ts.focusEd) { ts.focusEd = false; const n = el.querySelector<HTMLInputElement>('input.dt-ed'); if (n) { n.focus({ preventScroll: true }); if (ts.edit && !ts.edit.typed) n.select(); else n.setSelectionRange(n.value.length, n.value.length); revealV(el, n); } }
    else if (ts.focusCell && ts.cur && !ts.edit) { ts.focusCell = false; const b = el.querySelector<HTMLInputElement>(`.dt-c[data-i="${ts.cur.i}"][data-c="${ts.cur.c}"]`); if (b) { b.focus({ preventScroll: true }); revealV(el, b); } }
    if (ts.focusNr) { ts.focusNr = false; const n = el.querySelector<HTMLInputElement>('[data-a=nr]'); if (n) { n.focus({ preventScroll: true }); revealV(el, n); } }
    if (ts.focusColName) { ts.focusColName = false; const n = el.querySelector<HTMLInputElement>("[data-a=colin],[data-a=colch]"); if (n) { n.focus({ preventScroll: true }); n.select(); } }
    if (ts.focusNc) { ts.focusNc = false; const n = el.querySelector<HTMLInputElement>('[data-a=ncin]'); if (n) n.focus({ preventScroll: true }); }
    if (ts.focusConf) { ts.focusConf = false; const n = el.querySelector<HTMLInputElement>('[data-a=fillok]'); if (n) n.focus({ preventScroll: true }); }
  }
}
/* the width that is really visible: our own, or what a clipping ancestor lets through */
function visW(el: HTMLElement): number {
  let w = el.clientWidth; if (!w) return 0; const r = el.getBoundingClientRect();
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) { if (getComputedStyle(a).overflowX !== 'visible') w = Math.min(w, a.getBoundingClientRect().right - r.left); }
  return Math.max(0, Math.round(w));
}
/* only ever scroll our own root, and only vertically; never an ancestor */
function revealV(el: HTMLElement, n: Element | null): void {
  if (!n) return; const a = el.getBoundingClientRect(), b = n.getBoundingClientRect(), top = a.top + 48, bot = a.bottom - 12;
  if (b.top < top) el.scrollTop -= top - b.top; else if (b.bottom > bot) el.scrollTop += b.bottom - bot;
}
function fitPops(el: HTMLElement): void {
  const box = (el.querySelector<HTMLInputElement>('.dt-tbl') || el).getBoundingClientRect();
  el.querySelectorAll<HTMLElement>('.dt-prov,.dt-hist,.dt-dd,.dt-err,.dt-pv,.dt-note,.dt-hmenu,.dt-ncw.open').forEach((p) => {
    p.style.translate = '';
    const r = p.getBoundingClientRect(); let dx = 0;
    if (r.right > box.right + 4) dx = box.right + 4 - r.right;
    if (r.left + dx < box.left - 4) dx = box.left - 4 - r.left;
    if (dx) p.style.translate = Math.round(dx) + 'px 0';
  });
}

const tidOf = (o: Opts) => (TB(o.id) ? o.id : firstId());
const tableSpec = (s: TState): Sp => { if (isTableKind(s)) return SP(s); s.view = "table"; return SP(s); };
const suggestName = (id: string, s: TState, sp: Sp) => {
  const e = sp.f.find((x) => x.op === 'is'), q = TB(id).drawn && sp.f.some((x) => x.k === 'spoke' && x.op === 'over');
  return e ? `${q ? 'Quiet ' : ''}${e.v} ${TB(id).noun === 'customers' ? 'accounts' : TB(id).noun}` : 'New view';
};
function afterFilter(s: TState) { s.askDel = false; s.note = null; s.sel.clear(); s.shown = 40; s.menu = null; }
function wire(el: HTMLElement): void {
  if (Z.wired) return; Z.wired = true;
  const tg = (e: Event): HTMLElement => e.target as HTMLElement;
  const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void): void => { el.addEventListener(t, f); offs.push(() => el.removeEventListener(t, f)); };
  const redo = () => { if (Z.g) render(Z.g); };
  /** The tables a new link column may point to, read when a person asks for one. */
  const askTables = async (o: Opts, s: TState): Promise<void> => {
    if (s.newtables) return;
    const got = await V.ctx.data.get("data.list").catch(() => null);
    s.newtables = (Array.isArray(got) ? (got as Array<{ id: string; name: string }>) : []).map((t) => ({ id: t.id, name: t.name }));
    if (!V.dead) render(o);
  };
  const focusSel = (q: string) => { const n = el.querySelector<HTMLInputElement>(q); if (n) { n.focus({ preventScroll: true }); if (n.select) n.select(); } };
  on('click', (e) => {
    const o = Z.g; if (!o) return; Z.f.dismiss();
    const id = tidOf(o), s = o.view === 'table' ? TS(id) : null;
    if (s && s.prov && !tg(e).closest<HTMLElement>('.dt-prov') && !tg(e).closest<HTMLElement>('[data-a=prov]')) { s.prov = null; if (!tg(e).closest<HTMLElement>('[data-a]')) { redo(); return; } }
    if (s && s.hm && !tg(e).closest<HTMLElement>('.dt-thw')) { s.hm = null; if (!tg(e).closest<HTMLElement>('[data-a]')) { redo(); return; } }
    if (s && s.histOpen && !tg(e).closest<HTMLElement>('.dt-hist') && !tg(e).closest<HTMLElement>('[data-a=fhers]')) { s.histOpen = null; if (!tg(e).closest<HTMLElement>('[data-a]')) { redo(); return; } }
    if (s && s.edit && !tg(e).closest<HTMLElement>('.dt-td.ed') && !tg(e).closest<HTMLElement>('.dt-card.ed')) { commitEdit(o, id, s, { silent: true }); if (!tg(e).closest<HTMLElement>('[data-a]')) { redo(); return; } }
    if (s && s.menu && !tg(e).closest<HTMLElement>('.dt-w')) { s.menu = null; if (!tg(e).closest<HTMLElement>('[data-a]')) { redo(); return; } }
    const b = tg(e).closest<HTMLElement>('[data-a]'); if (!b || !el.contains(b)) return;
    if (b.tagName === 'INPUT') return;
    const a = (b.dataset.a ?? ""), k = (b.dataset.k ?? "") ?? "", sp = s ? SP(s) : null;
    if (a === 'row') { const x = V.LIST.find((y) => y.id === k); if (x && x.open) o.onOpen && o.onOpen({ kind: x.open[0], id: x.open[1] }); else o.onOpen && o.onOpen({ kind: 'data', id: k }); }
    else if (a === 'go') o.onOpen && o.onOpen({ kind: 'data', id: k });
    else if (a === 'back') o.onOpen && o.onOpen({ kind: 'files', id: 'company' });
    else if (a === 'vault') o.onOpen && o.onOpen({ kind: 'vault', id: o.view === 'table' ? (id === 'deals' ? 'hubspot' : id === 'invoices' ? 'postgres' : 'google') : 'drive' });
    else if (a === 'mopen') o.onOpen && o.onOpen({ kind: 'tool', id: 'files' });
    else if (a === 'chg') { const i = +(b.dataset.i ?? ""); ST.mounts.chg = ST.mounts.chg === i ? -1 : i; redo(); }
    else if (a === 'cmore') { ST.mounts.more[(b.dataset.i ?? "")] = 1; redo(); }
    else if (a === 'csee') { ST.mounts.see[k] = !ST.mounts.see[k]; redo(); }
    else if (a === 'cback') { const [mi = '0', ri = '0'] = k.split(':'); const r = CHG[+mi]?.[+ri], mt = V.MOUNTS[+mi]; if (!r || !mt) return; claim(o, { type: 'restore', mount: mt.name, file: r[2], when: r[4] }, () => { ST.mounts.back[k] = true; delete ST.mounts.failed; }, () => { ST.mounts.failed = k; }); }
    else if (a === 'cundo') { ST.mounts.back[k] = false; redo(); }
    else if (!s || !sp) return;
    else if (a === 'tab') { s.view = k; s.shown = 40; s.menu = null; s.saving = null; s.sel.clear(); redo(); }
    else if (a === 'where') { s.where = !s.where; redo(); }
    else if (a === 'move') claim(o, { type: 'move-table', id }, () => { s.moved = true; }, () => { s.saved = CANT; s.undo = null; });
    else if (a === 'src') opening(o, s, { type: 'open-source', id }, id === 'deals' ? 'Opening HubSpot in your browser.' : id === 'customers' ? 'Opening Customers 2026 in Google Sheets.' : 'Opening the database viewer.');
    else if (a === 'retry') { s.tried = 'Tried just now. HubSpot is still not answering. Vyre tries again every minute.'; redo(); }
    else if (a === 'more') { s.shown += 40; redo(); }
    else if (a === 'pick') { s.find = (b.dataset.n ?? ""); s.view = 'table'; redo(); }
    else if (a === 'lane') { s.view = 'cards'; s.find = ''; redo(); }
    else if (a === 'held') { s.held = !s.held; if (s.held && s.heldOpen < 0) s.heldOpen = 0; redo(); }
    else if (a === 'hopen') { const i = +(b.dataset.i ?? ""); s.heldOpen = s.heldOpen === i ? -1 : i; redo(); }
    else if (a === 'hperson') { s.find = (b.dataset.n ?? ""); s.held = false; s.shown = 40; redo(); }
    else if (a === 'hgoal') o.onOpen && o.onOpen({ kind: 'goal', id: 'calls' });
    else if (a === 'dsend') addEntry(o, id, s);
    else if (a === 'nlink') opening(o, s, { type: 'open-link', title: (b.dataset.n ?? "") }, `Opening ${(b.dataset.n ?? "")} in your browser.`);
    else if (a === 'norig') o.onOpen && o.onOpen({ kind: 'agent', id: k });
    else if (a === 'prov') { cancelEdit(s); s.prov = { i: +(b.dataset.i ?? ""), k }; s.histOpen = null; s.cur = s.cur || { i: +(b.dataset.i ?? ""), c: 0 }; redo(); }
    else if (a === 'fundo') undoLast(o, id, s);
    else if (a === 'fhers') { if (s.clash) { s.histOpen = { i: s.clash.i, k: s.clash.k }; redo(); } }
    else if (a === 'fillok') { const f = s.fill; s.fill = null; if (f) applyOps(o, id, s, f.ops, f.done); s.focusCell = true; redo(); }
    else if (a === 'fillno') { s.fill = null; s.focusCell = true; redo(); }
    else if (a === 'ncopen') { s.newcol = ''; s.newtype = 'text'; s.newchoices = ''; s.newcur = 'USD'; s.newto = ''; s.focusNc = true; Z.f.readGone(o, id, s); redo(); }
    else if (a === 'ncback') { Z.f.bringBack(o, id, s, b.dataset.k ?? ''); redo(); }
    else if (a === 'cedit') { const i = +(b.dataset.i ?? ""), ce = TB(id).cardEdit, r = s.rows[i]; if (!ce || !r) return; if (s.edit) commitEdit(o, id, s, { silent: true }); s.edit = { i, k: ce, c: -1, val: String(r[ce]), orig: String(r[ce]), typed: false, dd: null, err: '', t0: s.tick, card: true }; s.focusEd = true; redo(); }
    else if (a === 'm') { const m = (b.dataset.m ?? ""), i = +(b.dataset.i ?? ""); s.menu = s.menu && s.menu.m === m && s.menu.i === i ? null : { m, i }; redo(); }
    else if (a === 'mpick') {
      const mm = s.menu, v = (b.dataset.v ?? ""), cols = colsOf(id, sp); s.menu = null;
      if (!mm) { redo(); return; }
      if (mm.m === 'k') { const c = cols.find((x) => x.k === v); if (c && sp.f[mm.i]?.k !== v) sp.f[mm.i] = defClause(c, s); afterFilter(s); }
      else if (mm.m === 'op') { const cl = sp.f[mm.i]; if (cl) cl.op = v; afterFilter(s); }
      else if (mm.m === 'v') { const cl = sp.f[mm.i], c = cl && cols.find((x) => x.k === cl.k); if (cl) cl.v = c && c.ty === 'enum' ? v : Number(v); afterFilter(s); }
      else if (mm.m === 'g') sp.g = v;
      else if (mm.m === 'agg') s.tot[0] = v;
      else if (mm.m === 'aggc') s.tot[1] = v;
      redo();
    }
    else if (a === 'fclear') { sp.f = []; afterFilter(s); redo(); }
    else if (a === 'selall') { s.sel = new Set(view(id, s).map((r) => r._i)); redo(); }
    else if (a === 'fxdrop') { sp.x = sp.x.filter((x) => x !== k); s.fx = ''; s.saved = ''; redo(); }
    else if (a === 'undo') { const u = s.undo; if (u) { const t = s.sp[u.view] || sp; t.x = t.x.filter((x) => x !== u.k); s.fx = ''; } s.saved = ''; s.undo = null; redo(); }
    else if (a === 'sv') { s.saving = suggestName(id, s, sp); redo(); focusSel('[data-a=svname]'); }
    else if (a === 'svok') saveView(o, id, s);
    else if (a === 'bclear') { s.sel.clear(); redo(); }
    else if (COLUMN_PRESSES.includes(a ?? '')) { Z.f.columnPress(o, id, s, a ?? ''); redo(); }
    else if (JOB_PRESSES.includes(a ?? '')) { Z.f.jobPress(o, id, s, a ?? ''); redo(); }
    else if (a === 'bsend') bulkSend(o, id, s);
  });
  on('input', (e) => {
    const o = Z.g; if (!o) return; const d = tg(e).dataset.a, id = tidOf(o);
    if (d === 'find') { const s = TS(id); s.find = (tg(e) as HTMLInputElement).value; s.shown = 40; s.sel.clear(); render(o); }
    else if (d === 'ed') { const s = TS(id); if (s.edit) { s.edit.val = (tg(e) as HTMLInputElement).value; s.edit.typed = true; s.edit.dd = null; s.edit.err = ''; render(o); } }
    else if (d === 'nr') { TS(id).nrv = (tg(e) as HTMLInputElement).value; render(o); }
    else if (d === 'colin') { const c = TS(id).colAsk; if (c?.what === 'name') c.value = (tg(e) as HTMLInputElement).value; }
    else if (d === 'collabel') { const c = TS(id).colAsk; if (c?.what === 'label') c.to = (tg(e) as HTMLSelectElement).value; }
    else if (d === 'colch') { const c = TS(id).colAsk; const n = tg(e) as HTMLInputElement; if (c?.what === 'choices') c.titles[Number(n.dataset.i)] = n.value; }
    else if (d === 'colchadd') { const c = TS(id).colAsk; if (c?.what === 'choices') c.added = (tg(e) as HTMLInputElement).value; }
    else if (d === 'colkind') { const c = TS(id).colAsk; if (c?.what === 'kind') { Object.assign(c, { to: (tg(e) as HTMLSelectElement).value, lost: 0, token: '' }); render(o); } }
    else if (d === 'ncin') TS(id).newcol = (tg(e) as HTMLInputElement).value;
    else if (d === 'ncty') { TS(id).newtype = (tg(e) as HTMLSelectElement).value; render(o); if (TS(id).newtype === 'choice' || TS(id).newtype === 'status') focusSel('[data-a=ncch]'); if (TS(id).newtype === 'link') void askTables(o, TS(id)); }
    else if (d === 'ncto') TS(id).newto = (tg(e) as HTMLSelectElement).value;
    else if (d === 'ncch') TS(id).newchoices = (tg(e) as HTMLInputElement).value;
    else if (d === 'nccur') TS(id).newcur = (tg(e) as HTMLSelectElement).value;
    else if (d === 'bulk') TS(id).bdraft = (tg(e) as HTMLInputElement).value;
    else if (d === 'dadd') { const s = TS(id); s.addd = (tg(e) as HTMLInputElement).value; const f = tg(e).closest<HTMLElement>('.dt-fld'); if (f) f.classList.toggle('has', !!s.addd.trim()); }
    else if (d === 'svname') TS(id).saving = (tg(e) as HTMLInputElement).value;
  });
  on('keydown', (e) => {
    const o = Z.g; if (!o) return; const t = tg(e), d = t.dataset && t.dataset.a, id = tidOf(o), s = o.view === 'table' ? TS(id) : null;
    if (s && d === 'ed') {
      const ed = s.edit; if (!ed) return;
      const c = colsOf(id, SP(s)).find((x) => x.k === ed.k), kd = c ? kindOf(c) : 'text';
      if (e.key === 'Enter') { e.preventDefault(); finishEdit(o, id, s, ed.card ? 'none' : 'down'); }
      else if (e.key === 'Tab') { e.preventDefault(); finishEdit(o, id, s, ed.card ? 'none' : e.shiftKey ? 'left' : 'right'); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(s); s.focusCell = true; render(o); }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (kd === 'choice' || kd === 'person') && c) { e.preventDefault(); const n = optionsOf(s, c, ed).length, hi = hiOf(s, c, ed); ed.dd = Math.max(0, Math.min(n - 1, hi + (e.key === 'ArrowDown' ? 1 : -1))); render(o); }
      return;
    }
    if (s && d === 'nr') {
      if (e.key === 'Enter') { e.preventDefault(); const name = s.nrv.trim(); if (name) { const i = addRow(id, s, name); s.nrv = ''; s.fsave = { text: `Added ${name}. ${saveText(id, s)}`, undo: { ops: [], added: [i] } }; act(o, { type: 'add-row', id, row: i, name }); s.focusNr = true; render(o); } }
      else if (e.key === 'Escape') { s.nrv = ''; render(o); t.blur(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); const last = s.order[s.order.length - 1]; if (last != null) { s.cur = { i: last, c: 0 }; s.focusCell = true; render(o); } }
      return;
    }
    if (s && (d === 'colin' || d === 'colch' || d === 'colchadd')) { if (e.key === 'Enter') { e.preventDefault(); Z.f.columnPress(o, id, s, 'colok'); render(o); } else if (e.key === 'Escape') { s.colAsk = null; render(o); } return; }
    if (s && (d === 'ncin' || d === 'ncty' || d === 'ncch' || d === 'nccur' || d === 'ncto')) { if (e.key === 'Enter') { e.preventDefault(); addColumn(o, id, s, s.newcol || ''); render(o); if (s.newcol != null && (s.newtype === 'choice' || s.newtype === 'status')) focusSel('[data-a=ncch]'); } else if (e.key === 'Escape') { s.newcol = null; render(o); } return; }
    if (e.key === 'Escape') {
      if (o.view === 'table' && s) { if (d === 'svname') s.saving = null; else if (s.fill) { s.fill = null; s.focusCell = true; } else if (s.prov) s.prov = null; else if (s.hm) s.hm = null; else if (s.histOpen) s.histOpen = null; else if (s.menu) s.menu = null; else if (s.blk) { s.blk = null; s.anchor = null; } else if (s.cur && t.classList && t.classList.contains('dt-c')) s.cur = null; else return; render(o); }
      return;
    }
    if (e.key === 'Enter' && d !== 'cell') {
      if (d === 'find') askFind(o, id, TS(id));
      else if (d === 'bulk') bulkSend(o, id, TS(id));
      else if (d === 'dadd') addEntry(o, id, TS(id));
      else if (d === 'svname') saveView(o, id, TS(id));
      return;
    }
  });
  on('focusout', (e) => {
    const o = Z.g; if (!o || !tg(e).dataset || tg(e).dataset.a !== 'ed') return;
    const id = tidOf(o), s = TS(id);
    const into = e.relatedTarget; queueMicrotask(() => { if (s.edit && el.isConnected && !el.contains(document.activeElement) && !el.contains(into as Node | null)) { commitEdit(o, id, s, { silent: true }); render(o); } });
  });
  on('paste', (e) => {
    const o = Z.g; if (!o || o.view !== 'table') return; const id = tidOf(o), s = TS(id), onNr = tg(e).dataset && tg(e).dataset.a === 'nr';
    if (!s.cur && !onNr) return;
    const text = (e.clipboardData && e.clipboardData.getData('text')) || ''; if (!text) return;
    const multi = /[\t\n]/.test(text.replace(/\n+$/, '')), inInput = tg(e).tagName === 'INPUT' && !onNr; if (inInput && !multi) return;
    e.preventDefault(); if (s.edit) cancelEdit(s);
    if (multi) doPaste(o, id, s, text, onNr ? Infinity : null, onNr ? 0 : null);
    else { const cur = s.cur, c = cur && s.cols?.[cur.c]; const res = c && !lockMsg(id, c) ? resolve(id, s, c, text, { typed: true, val: text, dd: null, orig: '' }) : null; if (res && res.ok && cur && c) { const old = s.rows[cur.i]?.[c.k]; if (String(old) !== String(res.v)) applyOps(o, id, s, [{ i: cur.i, k: c.k, old, v: res.v }], ''); } }
    render(o);
  });
  on('dragstart', (e) => {
    const card = tg(e).closest && tg(e).closest<HTMLElement>('.dt-card[draggable=true]'); if (!card) return;
    const g = Z.g; if (!g) return; TS(tidOf(g)).dragI = +(card.dataset.i ?? ""); if (e.dataTransfer) { e.dataTransfer.setData('text/plain', (card.dataset.i ?? "")); e.dataTransfer.effectAllowed = 'move'; } card.classList.add('drag');
  });
  on('dragover', (e) => {
    const lane = tg(e).closest && tg(e).closest<HTMLElement>('.dt-lane'); if (!lane) return; e.preventDefault();
    el.querySelectorAll<HTMLElement>('.dt-lane.drop').forEach((l) => { if (l !== lane) l.classList.remove('drop'); }); lane.classList.add('drop');
  });
  on('drop', (e) => {
    const lane = tg(e).closest && tg(e).closest<HTMLElement>('.dt-lane'); if (!lane) return; e.preventDefault();
    const o = Z.g; if (!o) return; const id = tidOf(o), s = TS(id), i = s.dragI; s.dragI = null; if (i == null) return;
    const key = (lane.dataset.key ?? ""), to = (lane.dataset.lane ?? ""), r = s.rows[i];
    if (r && r[key] !== to) applyOps(o, id, s, [{ i, k: key, old: r[key], v: to }], `Moved ${nameOf(id, r)} to ${to}.`);
    render(o);
  });
  on('dragend', () => { el.querySelectorAll<HTMLElement>('.drag,.drop').forEach((n) => n.classList.remove('drag', 'drop')); });
}
/* the find field also takes sentences: a filter, "group by", "add a column: ..." */
  Object.assign(Z.f, { tablesView, mountsView, render, visW, revealV, fitPops, tidOf, tableSpec, suggestName, afterFilter, wire });
}
