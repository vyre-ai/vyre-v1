import { CastName } from '../cast.ts';
import type { Surface, SurfaceCtx } from "../surface.ts";
import { makePartsViews } from "./parts-views.ts";
import type { Dyn } from "./dyn.ts";
import { cleanDeep, esc as E } from "./esc.ts";
import type { StartLoad } from "./sample.ts";
import { clockOf } from "./clock.ts";
import { emptyStart } from "./sample.ts";
import { makePartsDoor } from "./parts-door.ts";
import { makeLicense, type LicenseStatus, type Who } from "./parts-license.ts";
import type { Accounts } from "./queries.ts";
import { I, IC, face, ib, mk, person } from "./parts-icons.ts";
import { mayShareKey, NOT_SHARED, whoUnsaid, type MayShare } from "../key-who.ts";
const stillBase = (): boolean => typeof document !== "undefined" && (document.documentElement.hasAttribute("data-vf-still") || !!(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches));
export function mountStart(el: Dyn, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0, gone = false, api: Dyn = null;
  const ac = new AbortController();
  const failed = (e?: unknown): void => { if ((e as { name?: string } | null)?.name === 'NotAvailableError') return; ctx.onAction({ type: 'failed' }); };
  const ask = (q: string, i?: unknown): Promise<Dyn> => ctx.data.get(q, i).catch(() => null);
  const handOver = (e: Dyn, via: string): boolean => { if (e && e.name === 'NotAvailableError') { ctx.onOpen({ kind: 'sign-in', id: via }); return true; } return false; };
  const clock = clockOf(ctx0);
  const o: Dyn = { el };
  const sync = () => { o.view = ctx.view === 'door' ? 'door' : ctx.view === 'join' ? 'join' : ctx.view === 'claim' ? 'claim' : 'first'; o.theme = ctx.theme; o.start = ctx.start || []; o.onAction = (a: Dyn) => { ctx.onAction(a); ctx.data.act('start.' + a.type, a).catch(failed); }; o.onOpen = (t: Dyn) => ctx.onOpen(t); };
  sync();
  const on = (type: string, fn: (e: Dyn) => void) => el.addEventListener(type, fn, { signal: ac.signal });
  const run = (D: StartLoad, status: LicenseStatus | null, me: Who | null, may: MayShare) => {
  const after = (fn: () => void, ms: number) => clock.after(ms, fn);
  const isStill = (): boolean => stillBase() || (o.start || []).includes("still");
  const { EXAMPLES, KINDS, TEAM, OPTS, LIM, HIST, HB, PHS, PPL, DEMO, AI, SUM } = D;
  const SIGNED = !DEMO && !!(me?.roles?.length || me?.permissions?.length);
  const SPACE: string = D.SPACE || 'your Space', BY: string = D.BY || 'Someone', YOU: string = D.YOU || 'you';
/* ---------- data ---------- */
const kindOf = (g: Dyn) => (/cost per lead|meta/i.test(g) ? 'meta' : /repl/i.test(g) ? 'replies' : 'calls');
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const TOK = new RegExp(`\\$\\d[\\d,]*|\\b\\d+ (?:${MONTHS})\\b|\\b\\d+ hours?\\b|\\b\\d+(?= demo)`, 'g');
const typeOf = (t: Dyn) => (t[0] === '$' ? 'money' : new RegExp(MONTHS).test(t) ? 'date' : /hour/.test(t) ? 'hours' : 'count');
const CLK: Record<string, Dyn> = { said: 15, who: 15, whoDone: 20, noai: 25, ai: 25, team: 35, access: 50, limits: 65, setup: 70, landed: 110, read: 40, looked: 55, found: 65, landedf: 95 };
const STAGES = ['empty', 'said', 'who', 'noai', 'ai', 'team', 'access', 'limits', 'setup', 'landed', 'later', 'folder', 'landedf', 'invite', 'history', 'history=done', 'chrome', 'lost', 'kit', 'kit=done'];
const LVL: Record<string, Dyn> = { said: 0, who: 0, noai: 1, ai: 2, team: 3, access: 4, limits: 5, setup: 6, landed: 7 };
const fmt = (s: Dyn) => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
/* ---------- state ---------- */
const ST: Dyn = { opt: null, claim: { stage: 'form', co: '', name: '', user: '', pw: '', pw2: '', code: '', err: '', busy: false }, phI: 0, sig: '', stage: 'empty', cur: 'empty', goal: '', draft: '', ai: '', aiKey: false, aiText: '', may: NOT_SHARED as MayShare, aiWho: null, teamOpen: '', shown: {}, apps: {}, drafts: {},
  lim: { spend: '$600', emails: '40', ask: 'before the first send' }, panel: '', clk: { base: 0, at: 0, on: false }, seen: new Set(), fresh: true, timers: [],
  later: {}, jn: { sent: [], to: 'mira', toOpen: false, notYou: false, draft: '', signed: true, via: 'Google' }, mkDone: false,
  who: '', aiErr: '', chrome: '', hist: { open: false, acc: {}, skip: {} }, kit: { done: false }, whoSub: false, aiFound: !!AI, aiPick: false, aiPanel: false, route: 'say', fd: {}, pick: '', org: { open: false, step: 0, name: '', emails: '', done: '' }, srv: { open: false, done: '' } };
const J = { sig: '' };
/** Told to the shell and to the host; true only when the host did it. */
const tell = (a: Dyn): Promise<boolean> => { ctx.onAction(a); return ctx.data.act('start.' + a.type, a).then(() => true, (e: unknown) => { failed(e); return false; }); };
function clearTimers() { ST.timers.forEach((c: Dyn) => c()); ST.timers = []; }
function later(fn: Dyn, ms: Dyn) { if (isStill()) { fn(); return; } ST.timers.push(after(fn, ms)); }
function preset(tok: Dyn) {
  clearTimers(); ST.seen = new Set(); ST.fresh = true; ST.mkDone = false;
  Object.assign(ST, { goal: DEMO ? EXAMPLES[0] : '', draft: '', ai: '', aiKey: false, aiText: '', teamOpen: '', shown: {}, apps: {}, drafts: {}, panel: '', later: {}, lim: { spend: '$600', emails: '40', ask: 'before the first send' },
    who: '', aiErr: '', chrome: '', hist: { open: false, acc: {}, skip: {} }, kit: { done: false }, whoSub: false, aiFound: !!AI, aiPick: false, aiPanel: false, route: 'say', fd: {}, pick: '', org: { open: false, step: 0, name: '', emails: '', done: '' }, srv: { open: false, done: '' } });
  ST.stage = tok === 'empty' ? 'empty' : tok === 'setup' ? 'setup' : tok === 'landed' || tok === 'landedf' ? 'landed' : tok === 'later' ? 'later' : tok === 'folder' ? 'folder' : /^kit/.test(tok) ? 'kit' : /^history/.test(tok) ? 'later' : 'said';
  ST.cur = tok;
  if (tok === 'empty') { ST.goal = ''; ST.draft = ''; ST.clk = { base: 0, at: 0, on: false }; return; }
  if (/^kit/.test(tok)) { ST.kit.done = tok === 'kit=done'; ST.who = 'Google'; ST.clk = { base: 0, at: 0, on: false }; return; }
  if (/^history/.test(tok)) {
    ST.hist.open = true; ST.who = 'Google'; ST.ai = AI;
    if (tok === 'history=done') { HIST.slice(0, 5).forEach((h: Dyn) => { (ST.hist.acc as Dyn)[h[0]] = 1; }); HIST.slice(5).forEach((h: Dyn) => { (ST.hist.skip as Dyn)[h[0]] = 1; }); }
    else HIST.slice(0, 2).forEach((h: Dyn) => { (ST.hist.acc as Dyn)[h[0]] = 1; });
    ST.clk = { base: 0, at: 0, on: false }; return;
  }
  if (tok === 'invite') { ST.clk = { base: 0, at: 0, on: false }; return; }
  if (tok === 'folder' || tok === 'landedf') {
    ST.route = 'folder'; ST.goal = HB.path; ST.who = 'Google'; (ST.shown as Dyn).ai = true; ST.ai = AI;
    ST.fd = { read: true, looked: true, found: true, opts: true };
    if (tok === 'landedf') ST.pick = HB.opts[0]?.[0] || '';
    ST.clk = { base: CLK[tok === 'folder' ? 'found' : 'landedf'], at: clock.now(), on: false }; return;
  }
  const l = tok === 'chrome' ? 4 : LVL[tok];
  if (tok === 'chrome') ST.chrome = DEMO ? 'in' : ''; else if (l >= 5) ST.chrome = 'skip';
  if (l >= 1 || tok === 'later') { ST.who = 'Google'; (ST.shown as Dyn).ai = true; }
  if (tok === 'who') ST.whoSub = true;
  if (tok === 'noai') ST.aiFound = false;
  if (l >= 2 || tok === 'later') ST.ai = AI;
  if (l === 3) { (ST.shown as Dyn).team = true; ST.teamOpen = 'mira'; }
  if (l === 4) (ST.shown as Dyn).access = true;
  if (tok === 'access') { ST.apps = { instantly: 'key', findymail: 'skip' }; ST.drafts = {}; }
  if (tok === 'chrome') ST.apps = { instantly: 'key', findymail: 'skip', apollo: 'skip' };
  if (l >= 5) { ST.apps = { instantly: 'key', findymail: 'skip', apollo: 'skip' }; if (l === 5) (ST.shown as Dyn).limits = true; }
  ST.clk = { base: CLK[tok === 'chrome' ? 'access' : tok] || 0, at: clock.now(), on: false };
}
const apps = () => KINDS[kindOf(ST.goal)];
const allResolved = () => apps()!.every((a: Dyn) => (ST.apps as Dyn)[a[0]]);
function emit(o: Dyn, id: Dyn) { ST.cur = id; o.onAction && o.onAction({ type: 'state', id }); }
function anchor(id: Dyn) { ST.clk = { base: CLK[id], at: clock.now(), on: id !== 'landed' }; }
function clockNow() { return ST.clk.base + (ST.clk.on && !isStill() ? (clock.now() - ST.clk.at) / 1000 : 0); }
/* ---------- goal sentence with pressable numbers and dates ---------- */
function goalHTML() {
  const g = ST.goal; let out = '', last = 0, i = 0; TOK.lastIndex = 0; let m;
  while ((m = TOK.exec(g))) {
    out += E(g.slice(last, m.index));
    out += `<button class="sr-w${ST.panel === 'g:' + i ? ' on' : ''}" data-a="tok" data-i="${i}" aria-expanded="${ST.panel === 'g:' + i}">${E(m[0])}</button>`;
    last = m.index + m[0].length; i++;
  }
  const tail = g.slice(last), end = /[.!?]$/.test(g) ? '' : '.';
  if (!tail && i) return out.replace(/(<button[^>]*>[^<]*<\/button>)$/, `<span class="nw">$1${end}</span>`);
  return out + E(tail) + end;
}
function goalTokens() { TOK.lastIndex = 0; const r = []; let m; while ((m = TOK.exec(ST.goal))) r.push({ i: m.index, t: m[0] }); return r; }
function goalPanel() {
  if (!/^g:/.test(ST.panel)) return '';
  const tk = goalTokens()[+ST.panel.slice(2)]; if (!tk) return '';
  const [q, opts] = OPTS[typeOf(tk.t)];
  const list = opts.includes(tk.t) ? opts : [tk.t].concat(opts);
  return `<div data-closes='[data-a="tok"][data-i="${+ST.panel.slice(2)}"]' class="sr-pn"><span class="q">${q}</span>${list.map((v: Dyn) => `<button class="sr-w${v === tk.t ? ' on' : ''}" data-a="pick" data-v="${E(v)}" aria-pressed="${v === tk.t}">${E(v)}</button>`).join('')}</div>`;
}
function limPanel() {
  const k = (ST.panel.match(/^l:(\w+)/) || [])[1]; if (!k) return '';
  const [q, opts] = LIM[k];
  return `<div data-closes='[data-a="lim"][data-k="${k}"]' class="sr-pn"><span class="q">${q}</span>${opts.map((v: Dyn) => `<button class="sr-w${v === (ST.lim as Dyn)[k] ? ' on' : ''}" data-a="limpick" data-k="${k}" data-v="${E(v)}" aria-pressed="${v === (ST.lim as Dyn)[k]}">${E(k === 'ask' ? ASKLBL[v] || v : v)}</button>`).join('')}</div>`;
}
/* ---------- views ---------- */
const arr = (key: Dyn) => { const n = !ST.seen.has(key) && !ST.fresh && !isStill(); ST.seen.add(key); return n ? ' sr-arr' : ''; };
const tickH = `<span class="sr-tk">${I.tick}</span>`;
const ASKLBL: Record<string, Dyn> = { 'before the first send': 'ask first', 'before every send': 'ask every time', 'only when stuck': 'ask when stuck' };
/* ---------- the frame ---------- */
function crumb() {
  const p = [];
  if (ST.who && PPL.jordan![0] !== 'you') p.push((PPL.jordan as string[])[0]);
  if (ST.ai) p.push(ST.ai);
  if (ST.stage === 'said') apps()!.forEach((a: Dyn) => { if ((ST.apps as Dyn)[a[0]] === 'key' || (ST.apps as Dyn)[a[0]] === 'in') p.push(a[1]); });
  if (ST.chrome === 'in') p.push('Chrome');
  return p.join(', ');
}
function clockH() {
  const cr = ST.stage === 'landed' ? '' : crumb();
  return `<span class="sr-clk">${cr ? `<span class="cr">${E(cr)}</span>` : ''}<b data-r="clk">${fmt(clockNow())}</b></span>`;
}
/* sr-dot: a 28 px square kept free for Vyre's dot mark (another lane draws it). */
const topH = (clock: Dyn, label?: Dyn) => `<div class="sr-top"><span class="sr-mark"><span class="sr-dot" aria-hidden="true"></span>${E(label || 'Vyre')}</span>${clock && DEMO ? clockH() : '<span></span>'}</div>`;
const foldTick = I.tick.replace('<svg', '<svg style="color:var(--green)"');
/* ---------- the door (kernel L38): signed out, signing in, an invite, a new device, what can go wrong ---------- */
const DR = { sig: '' };
const nameOf = (e: Dyn) => { const n = e.split('@')[0].replace(/[._-]+/g, ' ').trim(); return n ? n[0].toUpperCase() + n.slice(1) : ''; };
const mails = () => ST.org.emails.split(/[,;\s]+/).filter((x: Dyn) => x.includes('@'));
/* ---------- mount ---------- */
function render(o: Dyn) {
  const el = o.el, act: Dyn = typeof document === 'undefined' ? null : document.activeElement, fk = act && el.contains(act) && act.dataset ? act.dataset.k : '';
  const caret = fk && act.selectionStart != null ? act.selectionStart : null;
  const top = el.scrollTop;
  el.className = `v2 v2-start vsr${o.theme === 'dark' ? ' dark' : ''}${isStill() ? ' still' : ''}`; el.setAttribute('data-theme', o.theme === 'dark' ? 'dark' : 'light');
  el.innerHTML = o.view === 'claim' ? viewClaim(o) : o.view === 'door' ? viewDoor(o) : o.view === 'join' ? viewJoin() : lic.open() ? lic.view() : ST.stage === 'empty' ? viewEmpty() : ST.stage === 'kit' ? viewKit() : ST.stage === 'folder' ? viewFolder() : ST.stage === 'setup' ? viewSetup() : ST.stage === 'landed' ? viewLanded() : ST.stage === 'later' ? viewLater() : viewSaid(); // standard-ok: every value in these strings is escaped where it is put in (esc, cleanDeep)
  ST.seen.add('team-f'); ST.fresh = false;
  { const vf = (globalThis as Dyn).VyFaces; if (vf && vf.scan) vf.scan(el); }
  if (o.view === 'first' && ST.stage === 'setup') mountMake(o);
  el.scrollTop = top;
  // a redraw keeps a key that is typed and not yet sent: it goes back as the field's value, never into the HTML
  { const kf = ST.aiText ? el.querySelector('[data-k=aikey]') : null; if (kf) kf.value = ST.aiText; }
  if (fk) { const n = el.querySelector(`[data-k="${fk}"]`); if (n && n.focus) { n.focus(); if (caret != null && n.setSelectionRange) try { n.setSelectionRange(caret, caret); } catch (e) { failed(); } } }
}
function mountMake(o: Dyn) {
  // The set-up screen of the prototype mounts the Make surface here (lane s-make). A surface mounts nothing; it says one line and goes on when the door says it is ready.
  const host = o.el.querySelector('[data-r=mkin]'); if (host) host.innerHTML = `<div class="sr-col"><p class="sr-lead">${TEAM.mira ? `${E(CastName("mira"))} is setting up your workspace.` : 'Setting up your workspace.'}</p></div>`; // standard-ok: the one value is escaped with E
  if (ST.mkDone) return;
  ST.mkDone = true; ST.timers.push(ctx.data.watch('start.setup', {}, (v: Dyn) => { if (v && v.ready) toLanded(o); }));
}
function toLanded(o: Dyn) {
  if (ST.stage !== 'setup') return;
  ST.stage = 'landed'; anchor('landed'); render(o); emit(o, 'landed');
}
/* ---------- actions ---------- */
// A step with nothing behind it is passed over, so no screen says that something cannot be done.
function land(o: Dyn) { ST.stage = 'landed'; ST.panel = ''; anchor('landed'); render(o); return emit(o, 'landed'); }
function toLimits(o: Dyn) { if (!DEMO) return land(o); (ST.shown as Dyn).limits = true; anchor('limits'); render(o); emit(o, 'limits'); }
function toAccess(o: Dyn) { if (!apps()!.length) return toLimits(o); (ST.shown as Dyn).access = true; anchor('access'); render(o); emit(o, 'access'); }
function afterAI(o: Dyn) {
  later(() => { if (!TEAM.mira) return toAccess(o); (ST.shown as Dyn).team = true; ST.teamOpen = ''; anchor('team'); render(o); emit(o, 'team');
    later(() => toAccess(o), 2400); }, 900);
}
function settleWho(o: Dyn, v: Dyn) {
  ST.who = v; anchor('whoDone'); render(o);
  o.onAction && o.onAction({ type: 'who', provider: v }); emit(o, 'who');
  later(() => toAI(o), 700);
}
function toAI(o: Dyn) {
  (ST.shown as Dyn).ai = true;
  if (ST.aiFound) { ST.ai = AI; anchor('ai'); render(o); o.onAction && o.onAction({ type: 'ai', choice: AI }); emit(o, 'ai'); if (ST.stage === 'folder') return folderFlow(o, 0); afterAI(o); }
  else { anchor('noai'); render(o); emit(o, 'noai'); }
}
function folderFlow(o: Dyn, i: Dyn) {
  const steps = [['read', 'read'], ['looked', 'looked'], ['found', 'found'], ['opts', 'found']];
  if (i >= steps.length) return;
  later(() => { if (ST.stage !== 'folder') return; (ST.fd as Dyn)[steps[i]![0]!] = true; anchor(steps[i]![1]); render(o); emit(o, steps[i]![0]); folderFlow(o, i + 1); }, 800);
}
function resolveApp(o: Dyn, id: Dyn, how: Dyn) {
  if (how === 'key' && (ST.drafts as Dyn)[id]) ctx.data.act('start.app-key', { app: id, key: (ST.drafts as Dyn)[id] }).catch(failed); (ST.apps as Dyn)[id] = how; delete (ST.drafts as Dyn)[id];
  o.onAction && o.onAction({ type: how === 'skip' ? 'skip' : 'connect', app: id });
  render(o);
  checkLimits(o);
}
function checkLimits(o: Dyn) {
  if (allResolved() && ST.chrome && !(ST.shown as Dyn).limits) later(() => toLimits(o), ST.chrome === 'in' ? 2400 : 700);
}
function send(o: Dyn) {
  const t = ST.draft.trim(); if (!t) return;
  ST.goal = t; ST.draft = ''; ST.stage = 'said'; ST.shown = {}; ST.apps = {}; ST.drafts = {}; ST.ai = ''; ST.panel = ''; ST.seen = new Set();
  ST.who = ''; ST.chrome = ''; ST.whoSub = false; ST.aiPick = false; ST.aiPanel = false; ST.route = 'say'; ST.fd = {}; ST.pick = '';
  anchor('said'); ST.clk.on = true; ST.fresh = false;
  o.onAction && o.onAction({ type: 'say', text: t });
  // on a real Space the person typing is already signed in, so who they are is not asked
  if (SIGNED) { ST.who = 'you'; emit(o, 'said'); return toAI(o); }
  later(() => { if (!ST.who && ST.stage === 'said') { ST.whoSub = true; render(o); } }, 1500);
  render(o); emit(o, 'said');
}
function aiKeyGo(o: Dyn) {
  const key = ST.aiText;
  // A press that can not save says what is missing. When who it is for could not be read, the card under the field already says so.
  if (!key.trim()) { ST.aiErr = 'Paste a key first.'; return render(o); }
  if (whoUnsaid(ST.may, ST.aiWho)) { ST.aiErr = ST.may.unknown ? '' : 'Choose who can use this key first.'; return render(o); }
  const act = ST.may.ask && ST.aiWho === 'everyone' ? 'start.ai-key-everyone' : 'start.ai-key';
  const was = ST.ai;
  ST.aiText = ''; ST.aiWho = null; ST.aiKey = false; ST.aiPanel = false; ST.aiErr = ''; render(o);
  ctx.data.act(act, { key, idempotencyKey: 'start-' + clock.now() }).then(() => {
    if (gone) return;
    ST.ai = 'your key'; ST.aiPick = true; anchor('ai'); render(o); o.onAction && o.onAction({ type: 'ai', choice: 'key' });
    if (was) return;
    emit(o, 'ai'); if (ST.stage === 'folder') folderFlow(o, 0); else afterAI(o);
  }).catch((e: Dyn) => {
    failed(e); ST.aiErr = e && e.name === 'NotAvailableError' ? 'A key cannot be saved here.' : 'That key was not saved. Try again.'; render(o);
  });
}
function onClick(o: Dyn, e: Dyn) {
  const b = e.target.closest('[data-a]'); if (!b || !o.el.contains(b)) return;
  const a = b.dataset.a, k = b.dataset.k;
  if (o.view === 'claim') { claimClick(o, a); return; }
  if (o.view === 'first' && lic.open()) return lic.click(a);
  if (o.view === 'door' && (doorFormClick(o, a) || doorClick(o, a, b))) return;
  const emitSay = (t: Dyn) => o.onAction && o.onAction(t);
  if (a === 'example') { ST.draft = EXAMPLES[+b.dataset.i]; render(o); const f = o.el.querySelector('[data-k=goal]'); if (f) f.focus(); return; }
  if (a === 'send') return send(o);
  if (a === 'tok') { ST.panel = ST.panel === 'g:' + b.dataset.i ? '' : 'g:' + b.dataset.i; return render(o); }
  if (a === 'pick') { const tk = goalTokens()[+ST.panel.slice(2)]; if (tk) ST.goal = ST.goal.slice(0, tk.i) + b.dataset.v + ST.goal.slice(tk.i + tk.t.length); ST.panel = ''; render(o); return emitSay({ type: 'goal', text: ST.goal }); }
  if (a === 'useai') { ST.ai = b.dataset.v; ST.aiKey = false; ST.aiPick = true; anchor('ai'); render(o); emitSay({ type: 'ai', choice: ST.ai }); emit(o, 'ai'); return ST.stage === 'folder' ? folderFlow(o, 0) : afterAI(o); }
  // a Claude or ChatGPT plan signs in on the AI accounts page; what was typed goes along, to Home
  if (a === 'aiplan') { emitSay({ type: 'keep-goal', goal: String(ST.goal || ST.draft || '') }); return o.onOpen && o.onOpen({ kind: 'settings', id: 'ai' }); }
  if (a === 'aikey') { ST.aiKey = !ST.aiKey; render(o); const f = o.el.querySelector('[data-k=aikey]'); if (f) f.focus(); return; }
  if (a === 'aikeygo') return aiKeyGo(o);
  if (a === 'aiwho') { ST.aiWho = b.dataset.v; ST.aiErr = ''; return render(o); }
  if (a === 'chrome') { ST.chrome = 'in'; render(o); emitSay({ type: 'chrome', connected: true }); return checkLimits(o); }
  if (a === 'chromeskip') { ST.chrome = 'skip'; render(o); emitSay({ type: 'chrome', connected: false }); return checkLimits(o); }
  if (a === 'hist') { ST.hist.open = true; render(o); return emitSay({ type: 'history', sessions: SUM?.sessions, folders: SUM?.folders }); }
  if (a === 'hacc') { (ST.hist.acc as Dyn)[k] = 1; render(o); const h = HIST.find((x: Dyn) => x[0] === k); return emitSay({ type: 'history-project', folder: k, goal: h![2], sessions: h![1] }); }
  if (a === 'hskip') { (ST.hist.skip as Dyn)[k] = 1; render(o); return emitSay({ type: 'history-skip', folder: k }); }
  if (a === 'haccall') { HIST.forEach((h: Dyn) => { if (!(ST.hist.skip as Dyn)[h[0]]) (ST.hist.acc as Dyn)[h[0]] = 1; }); render(o); return emitSay({ type: 'history-project', folder: 'all' }); }
  if (a === 'install') { ST.kit.done = true; render(o); return emitSay({ type: 'install', id: 'price-watch', from: 'sam' }); }
  if (a === 'kitno') { ST.stage = 'empty'; ST.seen = new Set(); ST.fresh = false; render(o); return emitSay({ type: 'kit-skip' }); }
  if (a === 'kitopen') return o.onOpen && o.onOpen({ kind: 'app', id: 'price-watch' });
  if (a === 'lost') { (ST.jn as Dyn).lost = !(ST.jn as Dyn).lost; return render(o); }
  if (a === 'rec') { (ST.jn as Dyn).rec = k; render(o); return emitSay({ type: 'recover', via: k }); }
  if (a === 'who') { const v = b.dataset.v; if (v === 'Password') { ctx.onOpen({ kind: 'sign-in', id: 'password' }); return; } ST.whoErr = ''; ctx.data.act('start.sign-in', { via: v, who: '', space: '' }).then(() => settleWho(o, v)).catch((e: Dyn) => { if (handOver(e, v)) return; ST.whoErr = String((e && e.message) || 'That did not work. Try again.'); render(o); }); return; }
  if (a === 'aiother') { ST.aiPanel = !ST.aiPanel; return render(o); }
  if (a === 'aipick') { ST.ai = b.dataset.v; ST.aiPick = true; ST.aiPanel = false; ST.aiKey = false; render(o); return emitSay({ type: 'ai', choice: ST.ai }); }
  if (a === 'folder') { ST.stage = 'folder'; ST.route = 'folder'; ST.goal = HB.path; ST.who = ''; ST.shown = {}; ST.ai = ''; ST.aiPick = false; ST.aiPanel = false; ST.fd = {}; ST.pick = ''; ST.seen = new Set(); ST.fresh = false; anchor('said'); render(o); if (!HB.path) return; emitSay({ type: 'folder', path: HB.path }); return emit(o, 'folder'); }
  if (a === 'fpick') { const ch = HB.opts[+b.dataset.i]; ST.pick = ch[0]; ST.stage = 'landed'; anchor('landedf'); ST.clk.on = false; render(o); emitSay({ type: 'start', choice: ch[0] }); return emit(o, 'landed'); }
  if (a === 'org') { ST.org.open = !ST.org.open; return render(o); }
  if (a === 'orgnext') { ST.org.name = (ST.org.name || '').trim() || SPACE; ST.org.step = 1; render(o); emitSay({ type: 'space', name: ST.org.name }); const f = o.el.querySelector('[data-k=orgmail]'); if (f) f.focus(); return; }
  if (a === 'orgsend') { const m = mails(); if (!m.length) return; return orgDone(o, { type: 'invite', name: ST.org.name, emails: m }, `${ST.org.name} is ready. ${m.map(nameOf).join(' and ')} ${m.length > 1 ? 'are' : 'is'} invited.`); }
  if (a === 'orglink') { ST.org.name = ST.org.name || SPACE; return orgDone(o, { type: 'invite-link', name: ST.org.name }, `${ST.org.name} is ready. The link is copied.`); }
  if (a === 'srv') { ST.srv.open = !ST.srv.open; return render(o); }
  if (a === 'srvpick') { const nm = ST.org.name || SPACE; ST.srv.done = `${nm} moves to ${b.dataset.v === 'server' ? 'the server' : 'that computer'} and keeps its address.`; render(o); return emitSay({ type: 'home', kind: b.dataset.v }); }
  if (a === 'jwho') { ST.jn.signed = true; ST.jn.via = b.dataset.v === 'an email link' ? 'an email link' : b.dataset.v; render(o); return emitSay({ type: 'who', provider: b.dataset.v, person: 'priya' }); }
  if (a === 'team') { ST.teamOpen = ST.teamOpen === k ? '' : k; return render(o); }
  if (a === 'key') { const f = o.el.querySelector(`[data-k="${k}"]`); if (f && f.value.trim().length >= 4) resolveApp(o, k, 'key'); return; }
  if (a === 'signin') return resolveApp(o, k, 'in');
  if (a === 'skip') return resolveApp(o, k, 'skip');
  if (a === 'skipall') { apps()!.forEach((x: Dyn) => { if (!(ST.apps as Dyn)[x[0]]) (ST.apps as Dyn)[x[0]] = 'skip'; }); if (!ST.chrome) ST.chrome = 'skip'; o.onAction && o.onAction({ type: 'skip', app: 'all' }); render(o); if (!(ST.shown as Dyn).limits) later(() => toLimits(o), 700); return; }
  if (a === 'lim') { ST.panel = ST.panel === 'l:' + k ? '' : 'l:' + k; return render(o); }
  if (a === 'limpick') { (ST.lim as Dyn)[k] = b.dataset.v; ST.panel = ''; render(o); return emitSay({ type: 'limit', key: k, value: (ST.lim as Dyn)[k] }); }
  if (a === 'go' && !DEMO) return land(o);
  if (a === 'go') { ST.stage = 'setup'; ST.panel = ''; anchor('setup'); ST.clk.on = true; render(o); emitSay({ type: 'go', goal: ST.goal, limits: Object.assign({}, ST.lim) }); return emit(o, 'setup'); }
  if (a === 'open') { ST.clk.on = false; return emitSay({ type: 'done', goal: String(ST.goal || '') }); }
  if (a === 'lphone') { (ST.later as Dyn).phone = 1; render(o); return emitSay({ type: 'phone' }); }
  if (a === 'ldisk') { (ST.later as Dyn).disk = 1; render(o); return o.onOpen && o.onOpen({ kind: 'sys', id: DEMO ? 'storage' : 'backups' }); }
  if (a === 'lno') { (ST.later as Dyn)['no' + k] = 1; return render(o); }
  /* join */
  if (a === 'goal') return o.onOpen && o.onOpen({ kind: 'goal', id: 'calls' });
  if (a === 'toopen') { ST.jn.toOpen = !ST.jn.toOpen; return render(o); }
  if (a === 'to') { ST.jn.to = k; ST.jn.toOpen = false; return render(o); }
  if (a === 'jsend') return jsend(o);
  if (a === 'notyou') { ST.jn.notYou = true; render(o); return emitSay({ type: 'switch-account' }); }
}
/** The line says it is done only once the host did it. */
function orgDone(o: Dyn, a: Dyn, line: string) {
  void tell(a).then((ok) => { if (gone) return; ST.org.done = ok ? line : ''; ST.org.failed = !ok; render(o); });
}
function jsend(o: Dyn) {
  const t = ST.jn.draft.trim(); if (!t) return;
  ST.jn.sent.push(t); ST.jn.draft = ''; render(o); o.onAction && o.onAction({ type: 'say', to: ST.jn.to, text: t });
  const f = o.el.querySelector('[data-k=jsay]'); if (f) f.focus();
}
function onInput(o: Dyn, e: Dyn) {
  const t = e.target, k = t.dataset && t.dataset.k; if (!k) return;
  if (typed(o, k, t.value)) return;
  if (k === 'lcode') return lic.typed(t.value);
  if (k === 'goal') { ST.draft = t.value; const b = o.el.querySelector('.sr-send'); if (b) b.classList.toggle('off', !t.value.trim()); }
  else if (k === 'aikey') { ST.aiText = t.value; const b = o.el.querySelector('.sr-kb'); if (b) b.classList.toggle('on', !!t.value.trim() && !whoUnsaid(ST.may, ST.aiWho)); }
  else if (k === 'dmailto') { if ((ST as Dyn).door) (ST as Dyn).door.mailTo = t.value; }
  else if (k === 'orgname') ST.org.name = t.value;
  else if (k === 'orgmail') { ST.org.emails = t.value; const bb = o.el.querySelector('[data-a=orgsend]'); if (bb) bb.classList.toggle('on', !!t.value.trim()); }
  else if (k === 'jsay') { ST.jn.draft = t.value; const b = o.el.querySelector('.sr-send'); if (b) b.classList.toggle('off', !t.value.trim()); }
  else { (ST.drafts as Dyn)[k] = t.value; const r = t.parentNode, add = r.querySelector('[data-a=key]'); if (t.value && !add) render(o); else if (!t.value && add) render(o); }
}
function onKey(o: Dyn, e: Dyn) {
  if (e.key !== 'Enter') return;
  const k = e.target.dataset && e.target.dataset.k; if (!k) return;
  if (k === 'lcode') return lic.click('lic-go');
  if (k === 'dmailto') { const sb = o.el.querySelector('[data-a=dsend]'); if (sb) onClick(o, { target: sb }); return; }
  const enter = ({ duser: 'dsubmit', dpw: 'dsubmit', dcode: 'dcodego', cco: 'cgo', cname: 'cgo', cuser: 'cgo', cpw: 'cgo', cpw2: 'cgo' } as Dyn)[k];
  if (enter) { const bt = o.el.querySelector('[data-a=' + enter + ']'); if (bt) onClick(o, { target: bt }); return; }
  if (k === 'goal') send(o); else if (k === 'aikey') o.el.querySelector('[data-a=aikeygo]') && onClick(o, { target: o.el.querySelector('[data-a=aikeygo]') });
  else if (k === 'jsay') jsend(o);
  else if (k === 'orgname') onClick(o, { target: o.el.querySelector('[data-a=orgnext]') });
  else if (k === 'orgmail') onClick(o, { target: o.el.querySelector('[data-a=orgsend]') });
  else if ((ST.drafts as Dyn)[k] && (ST.drafts as Dyn)[k].trim().length >= 4) resolveApp(o, k, 'key');
}
function onPaste(o: Dyn, e: Dyn) {
  const k = e.target.dataset && e.target.dataset.k;
  if (!k || ['goal', 'aikey', 'jsay', 'orgname', 'orgmail', 'dmailto', 'lcode'].includes(k)) return;
  after(() => { if (e.target.value && e.target.value.trim().length >= 8) { (ST.drafts as Dyn)[k] = e.target.value; resolveApp(o, k, 'key'); } }, 60);
}
const { viewEmpty, viewSaid, viewFolder, viewKit, viewSetup, viewLanded, viewLater, viewJoin, viewDoor } = makePartsViews({ D, SPACE, BY, YOU, BYNAME: (PPL.jordan as string[])[0], ASKLBL, I, IC, ST, allResolved, apps, arr, face, foldTick, goalHTML, goalPanel, ib, isStill, kindOf, limPanel, mk, o, on, person, tickH, topH });
const { viewClaim, claimClick, typed, doorFormClick, doorFresh, doorDevice, doorClick } = makePartsDoor({ ST, ctx: { get data() { return ctx.data; } }, render, topH, ib, IC, failed, handOver, tell, PPL, SPACE, DEMO });
const lic = makeLicense({ status, who: me, ctx: () => ctx, top: topH(false), alive: () => !gone, draw: (focus) => { render(o); const at = focus ? '[data-k=lcode]' : lic.open() ? null : '[data-k=goal]'; const f = at && el.querySelector(at); if (f) f.focus(); } });
on('click', (e: Dyn) => onClick(o, e));
on('input', (e: Dyn) => onInput(o, e));
on('keydown', (e: Dyn) => onKey(o, e));
on('paste', (e: Dyn) => onPaste(o, e));
on('mousedown', (e: Dyn) => { if (e.target.closest && e.target.closest('.sr-ex')) e.preventDefault(); });
let stopTicks: Array<() => void> = [];
/** A repeating tick on the product clock: `fn` returns false to stop. */
const every = (fn: () => boolean, ms: number) => { let c: () => void = () => {}; const step = () => { c = clock.after(ms, () => { if (fn()) step(); }); }; step(); return () => c(); };
const remount = () => {
  ST.opt = (D as Dyn).OPT || null;
  const st = o.start || [], tok = STAGES.filter((x: Dyn) => st.includes(x) && x !== 'invite' && x !== 'lost')[0];
  const sig = o.view + '|' + st.join(',');
  if (o.view === 'first' && (ST.sig !== sig)) { ST.sig = sig; preset(tok || 'empty'); }
  if (o.view === 'door' && DR.sig !== sig) { DR.sig = sig; (ST as Dyn).door = doorFresh(st); }
  if (o.view === 'door' && (ST as Dyn).door && (ST as Dyn).door.s === 'device') doorDevice(o);
  if (o.view === 'join' && J.sig !== sig) { J.sig = sig; ST.jn = { sent: [], to: 'mira', toOpen: false, notYou: false, draft: '', signed: !(st.includes('invite') || st.includes('lost')), via: 'Google', lost: st.includes('lost'), rec: '' }; }
  stopTicks.forEach((s) => s()); stopTicks = [];
  render(o);
  if (o.view === 'first') {
    const focused = (n: Dyn) => typeof document !== 'undefined' && document.activeElement === n;
    stopTicks.push(every(() => { if (gone) return false; const f = el.querySelector('[data-k=goal]'); if (isStill() || !f || focused(f) || f.value) return true; ST.phI++; f.setAttribute('placeholder', PHS[ST.phI % PHS.length]); return true; }, 4000));
    if (ST.stage === 'empty' && !isStill()) { const f = el.querySelector(lic.open() ? '[data-k=lcode]' : '[data-k=goal]'); if (f) f.focus(); }
    stopTicks.push(every(() => { if (gone) return false; const c = el.querySelector('[data-r=clk]'); if (c && ST.clk.on) c.textContent = fmt(clockNow()); return true; }, 1000));
  }
};
ST.may = may; ST.aiWho = null;
remount();
api = { update: () => remount(), stop: () => { stopTicks.forEach((s) => s()); clearTimers(); }, state: () => ST.cur, clock: () => fmt(clockNow()) };
  };
  // the license step is the first run's only, so nothing about the license is asked for the other views
  const first = <T>(q: string): Promise<T | null> => (o.view === 'first' ? ask(q) : Promise.resolve(null));
  Promise.all([ask('start.load'), ask('session.me'), ask('start.options'), first<LicenseStatus>('start.license'), first<Who>('start.whoami'), first<Accounts>('start.accounts'), o.view === 'first' ? mayShareKey(ctx.data, 'start.may-share') : NOT_SHARED]).then(([load, me, opt, license, who, accounts, may]) => {
    if (gone) return;
    const base = cleanDeep(load ?? emptyStart()) as Dyn;
    if (me && typeof me.name === 'string') base.PPL = { ...base.PPL, jordan: [cleanDeep(me.name), ''] };
    base.OPT = opt && typeof opt === 'object' ? cleanDeep(opt) : null;
    // an AI account that is already connected is not asked for again, and is not called missing
    const account = accounts?.providers?.[0];
    if (!base.DEMO && !base.AI && account) base.AI = cleanDeep(String(account.itemName ?? account.name ?? ''));
    run(base, license, who, may);
  });
  return { update(c) { ctx = { ...ctx, ...c } as SurfaceCtx; sync(); if (api) api.update(); }, say: () => false, hint: () => 'Say what you want done', unmount() { gone = true; ac.abort(); api && api.stop(); el.innerHTML = ''; el.className = ''; } };
}
