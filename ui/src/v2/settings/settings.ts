import { CastName } from '../cast.ts';
import { isPhoneWidth } from "../../SidePane/layout.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { makePartsIcons } from "./parts-icons.ts";
import { makePartsPages } from "./parts-pages.ts";
import { waySayer } from "../shell/path-say.ts";
import { personalSpace } from "../older.ts";
import { makePeople } from "./people.ts";
import { makeRoles } from "./roles.ts";
import { makeTeams } from "./teams.ts";
import { makeBackups } from "./backups.ts";
import { makeCloud } from "./cloud.ts";
import { makeNumbers } from "./numbers.ts";
import { makeNotify } from "./notify.ts";
import { makeSpend } from "./spend.ts";
import { makeNetwork } from "./network.ts";
import { makePrivacy } from "./privacy.ts";
import { makeMessaging } from "./messaging.ts";
import { makeSpeed } from "./speed.ts";
import { makeGeneral } from "./general.ts";
import { makeAppearance } from "./appearance.ts";
import { makeExport } from "./export.ts";
import { makeKeeping } from "./keeping.ts";
import { makeErasing } from "./erasing.ts";
import { makeChats } from "./chats.ts";
import { makeOwnParts } from "./own-parts.ts";
import { OWN_PARTS } from "./own-list.ts";
import { makeComputers } from "./computers.ts";
import { makeServices } from "./services.ts";
import { makeThisComputer } from "./this-computer.ts";
import { makeOutside } from "./outside.ts";
import { makeGithub } from "./github.ts";
import { hasGithubReturn } from "./github-return.ts";
import type { Dyn } from "./dyn.ts";
import { cleanDeep, esc as E } from "./esc.ts";
import { BAD_LICENSE_CODE, LICENSE_SHAPE } from "../license-code.ts";
import { makeSettingsLoad, type SettingsLoad } from "./sample.ts";
import { clockOf } from "./clock.ts";
import { aiFromProviders, applyOverlay, emptySettings } from "./overlay.ts";
import { refused } from "./refused.ts";
import { mayShareKey, whoUnsaid, type MayShare } from "../key-who.ts";
import { makeAddAccount } from "./add-account.ts";
import { arrange, makeAiUsage, refOf, weekUsed } from "./ai-rows.ts";
import { plainLine, safeHttps } from "./signin-say.ts";
import { dayWord, deviceZone, partsIn } from "../../../../lib/zones.ts";
void makeSettingsLoad;
const P = (d: Dyn, w = 1.6) => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  chev: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'), back: P('<path d="M9.5 3.5L5 8l4.5 4.5"/>'), check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), plus: P('<path d="M8 3v10M3 8h10"/>'),
  updown: P('<path d="M5.5 6.5L8 4l2.5 2.5M5.5 9.5L8 12l2.5-2.5"/>', 1.4), search: P('<circle cx="7" cy="7" r="4"/><path d="M10 10l3 3"/>'),
  profile: P('<circle cx="8" cy="5.5" r="2.6"/><path d="M3 13.5c.6-2.6 2.5-3.8 5-3.8s4.4 1.2 5 3.8"/>'),
  preferences: P('<path d="M3 5h6M12 5h1M3 11h1M7 11h6"/><circle cx="10.5" cy="5" r="1.5"/><circle cx="5.5" cy="11" r="1.5"/>'),
  notifications: P('<path d="M4 11.5V7.5a4 4 0 018 0v4l1 1H3z"/><path d="M6.8 14h2.4"/>'),
  security: P('<rect x="3.5" y="7" width="9" height="6.5" rx="1.8"/><path d="M5.5 7V5.5a2.5 2.5 0 015 0V7"/>'),
  general: P('<rect x="2.5" y="3" width="11" height="10" rx="2.2"/><path d="M2.5 6.5h11"/>'),
  members: P('<circle cx="6" cy="6" r="2.2"/><path d="M2 13c.4-2.2 2-3.2 4-3.2s3.6 1 4 3.2"/><path d="M10.5 4.2a2.1 2.1 0 010 3.6M11.5 10c1.4.3 2.2 1.3 2.5 3"/>'),
  ai: P('<path d="M8 2.5l1.2 3.3 3.3 1.2-3.3 1.2L8 11.5 6.8 8.2 3.5 7l3.3-1.2z"/><path d="M12.5 11v3M11 12.5h3"/>'),
  servers: P('<rect x="2.5" y="3" width="11" height="4" rx="1.4"/><rect x="2.5" y="9" width="11" height="4" rx="1.4"/><path d="M5 5h.01M5 11h.01"/>'),
  storage: P('<ellipse cx="8" cy="4.5" rx="5" ry="2"/><path d="M3 4.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>'),
  integrations: P('<path d="M6.5 9.5l3-3M5 8l-1.2 1.2a2.2 2.2 0 003.1 3.1L8 11M11 8l1.2-1.2a2.2 2.2 0 00-3.1-3.1L8 5"/>'),
  permissions: P('<path d="M8 2.5l4.5 1.6v4c0 2.6-1.8 4.4-4.5 5.4-2.7-1-4.5-2.8-4.5-5.4v-4z"/><path d="M6 8l1.5 1.5L10.2 6.8"/>'),
  audit: P('<path d="M4.5 2.5h5l3 3v8h-8z"/><path d="M9.5 2.5v3h3M6 8.5h4M6 11h4"/>'),
  home: P('<path d="M3 7.5L8 3l5 4.5V13H3z"/>'),
};
const DEV: Record<string, Dyn> = {
  mini: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="10" width="25" height="12" rx="4"/><path d="M9 16h7"/></svg>',
  laptop: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="7" width="20" height="14" rx="2"/><path d="M3.5 24.5h25"/></svg>',
  studio: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="6" width="19" height="19" rx="4.5"/><path d="M6.5 19h19"/></svg>',
  cloud: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 23a5 5 0 01-.6-9.96A7 7 0 0122.5 12a5.5 5.5 0 01-.5 11z"/></svg>',
  rent: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="20" height="8" rx="2.5"/><rect x="6" y="18" width="20" height="8" rx="2.5"/><path d="M10 10h.01M10 22h.01"/></svg>',
  drive: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="9" width="22" height="14" rx="3.5"/><path d="M21 16h.01"/></svg>',
  folder: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10.5a2 2 0 012-2h5l2.5 3H25a2 2 0 012 2V22a2 2 0 01-2 2H7a2 2 0 01-2-2z"/></svg>',
  bucket: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 10.5h19l-2 14.5h-15z"/><ellipse cx="16" cy="10.5" rx="9.5" ry="2.6"/></svg>',
  mount: '<svg class="vg-dev" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 23a5 5 0 01-.6-9.96A7 7 0 0122.5 12a5.5 5.5 0 01-.5 11z"/><path d="M16 14v6M13.5 17.5L16 20l2.5-2.5"/></svg>',
};
const AG: Record<string, Dyn> = { mira: 'Mira', otto: 'Otto', sage: 'Sage', rook: 'Rook' };
const AGROLE: Record<string, Dyn> = { mira: 'Writes and sends the outreach', otto: 'Reads and checks the work', sage: 'Keeps the inbox in order', rook: 'Runs the nightly checks' };
const face = (k: Dyn, s = 24, state = 'idle') => {
  const vf = (globalThis as Dyn).VyFaces; const inner = vf && vf.face ? vf.face(k, { size: s, state }) : "";
  return `<span class="vf" data-agent="${k}" data-size="${s}" data-state="${state}" style="--s:${s}px">${inner}</span>`;
};
const stillBase = (): boolean => typeof document !== "undefined" && (document.documentElement.hasAttribute("data-vf-still") || !!(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches));

export function mountSettings(el: Dyn, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0, gone = false, api: Dyn = null, endAdding = (): void => {};
  const ac = new AbortController();
  /** Give a saved key to everyone, or take it back; the row is what the product answers afterwards. */
  const shareOrTakeBack = (id: string, allow: boolean): Promise<string> => ctx.data.act('settings.share-account', { providerId: id, allow })
    .then(() => ctx.data.get('settings.providers')).then((v: Dyn) => {
      const still = aiFromProviders(v ? cleanDeep(v) : null)?.accts[id]?.shared === true;
      return !allow && still ? 'Only the person whose key it is can take it back.' : '';
    }).catch((e) => refused('That was not changed.', e));
  const failed = (e?: unknown): void => { if ((e as { name?: string } | null)?.name === 'NotAvailableError') return; ctx.onAction({ type: 'failed' }); };
  const ask = (q: string, i?: unknown): Promise<Dyn> => ctx.data.get(q, i).catch(() => null);
  // chats that waited for a license code go into their projects the moment there is one
  const fileWaiting = (): void => void ctx.data.act('settings.file-waiting', {}).catch((e: unknown) => globalThis.reportError?.(e));
  let idemN = 0; const idem = (): string => 'set-' + clock.now() + '-' + (idemN++);
  const opts: Dyn = {};
  const sayWay = waySayer((a) => ctx.onAction(a));
  /* views that open on one page of Settings; "backups" and "machines" because "storage" and "install" are system views */
  const PAGE_OF: Record<string, string> = { team: 'members', members: 'members', general: 'general', network: 'network', speed: 'speed', spend: 'spend', audit: 'audit', backups: 'storage', machines: 'servers', numbers: 'integrations' };
  const sync = () => { opts.view = 'settings'; opts.theme = ctx.theme; const asked = PAGE_OF[ctx.view] ?? ''; opts.start = asked && !(ctx.start || []).some((t: Dyn) => String(t).startsWith('page=')) ? [...(ctx.start || []), 'page=' + asked] : ctx.start || []; opts.onAction = (a: Dyn) => ctx.onAction(a); opts.onOpen = (o: Dyn) => ctx.onOpen(o); };
  sync();
  const on = (type: string, fn: (e: Dyn) => void) => el.addEventListener(type, fn, { signal: ac.signal });
  const clock = clockOf(ctx0); const later = (fn: () => void, ms: number) => void clock.after(ms, fn);
  const still = (): boolean => stillBase() || (opts.start || []).includes("still");
  const run = (D: SettingsLoad, may: MayShare) => {
  const { LICENSE, ME, MEID, TOOLS, LONG_PROJECTS, GROUPS, NAME, ORDER, BASE_SERVERS, LOAD, SIZES, PROVIDERS, SETUP_LINES, VAULT_KEYS, INTEG, MCPS, ACCTS, PEOPLE, ROLES, DIAL, ASKS, ALLOWED0, MENUS, DEF, POL, REPOS, RMDATA, NT_RULES, AIPROV, SAMPLE } = D;
const ROLEVAL = (id: Dyn) => 'role-' + id;
const SPACE: string = D.SPACE || 'this workspace';
const S: Dyn = { page: 'home', say: false, q: '', open: {}, menu: null, conf: null, vals: Object.assign({}, DEF), tg: { budget: true, tell: true }, mutes: {},
  servers: BASE_SERVERS.map((x: Dyn) => Object.assign({}, x)), mainId: 'mini', addS: null, cloud: { prov: 'Hetzner', size: 'm' }, rent: { addr: '', key: VAULT_KEYS[3] }, own: { joined: false }, setup: null,
  addT: null, bucket: { name: '', key: VAULT_KEYS[0], done: false }, netf: '', storeDone: null, usedBucket: false,
  integAdd: false, integQ: '', integDone: null, integRem: {}, mcp: false, inv: false, copied: '', allowed: ALLOWED0.slice(), roles: {}, dial: 'mile', applied: {}, tick: 0 };
let cur: Dyn = null;
S.focus = null; S.asks = ASKS.slice(); S.invN = 0;
const fmtAt = (at: number): string => { const z = deviceZone(), p = partsIn(at, z); return dayWord(at, clock.now(), z) + ' ' + String(p.hour).padStart(2, '0') + ':' + String(p.minute).padStart(2, '0'); };
const hhmm = (at = clock.now()) => { const p = partsIn(at, deviceZone()); return String(p.hour).padStart(2, "0") + ":" + String(p.minute).padStart(2, "0"); };
S.nt = { away: false, since: '', hint: false, custom: [], on: [true, true, true, true, true] };
S.ai = { order: D.ai.order, accts: D.ai.accts, add: false, prov: null, key: '', addr: '', naddr: '', note: null, conf: null, models: false, may, who: null, rep: null, nkey: '', ren: null, renVal: '', sign: null };
S.x = { pend: 'ask', toolSel: null, gone: {}, ghOpen: false, keysOpen: false, keyForm: false, keyName: '', keyNew: null, keyRev: null, keyGone: {}, keys: D.keys, kb: false, copy: null, rm: null, rmDone: {}, teams: D.teams, teamOpen: null, teamForm: false, teamName: '', ex: null, exp: {}, lic: { open: false, code: '', err: '', busy: false } };
const tokens = (o: Dyn) => (o.start || []).map(String);
const tok = (t: Dyn, k: Dyn) => { const a = t.find((x: Dyn) => x === k || x.startsWith(k + '=')); return a == null ? null : (a.includes('=') ? a.slice(k.length + 1) : true); };
const val = (k: Dyn) => S.vals[k];
const svr = () => S.servers;

/* ---------- little builders ---------- */
const row = (o: Dyn) => {
  const inner = `${o.lead || ''}<span class="vg-t"><b>${o.t}</b>${o.s ? `<span class="${o.warn ? 'w' : ''}">${o.s}</span>` : ''}</span>${o.r || o.chev ? `<span class="vg-r">${o.r || ''}${o.chev ? `<span class="vg-chev">${I.chev}</span>` : ''}</span>` : ''}`;
  const more = o.more ? `<div class="vg-more">${o.more}</div>` : '';
  if (o.a) return `<div class="vg-row${o.open ? ' open' : ''}${o.lead ? ' hl' : ''}"><button class="vg-main" data-a="${o.a}" ${o.attrs || ''}>${inner}</button>${more}</div>`;
  return `<div class="vg-row"><div class="vg-main" ${o.attrs || ''}>${inner}</div>${more}</div>`;
};
const list = (rows: Dyn) => `<div class="vg-list">${rows.join('')}</div>`;
const sec = (title: Dyn, body: Dyn, note: Dyn) => `<section class="vg-sec">${title ? `<h2>${title}</h2>` : ''}${body}${note ? `<p class="vg-note">${note}</p>` : ''}</section>`;
const bar = (pct: Dyn, warn: Dyn) => `<span class="vg-bar${warn ? ' warn' : ''}"><i style="width:${pct}%"></i></span>`;
const btn = (label: Dyn, a: Dyn, extra = '', cls = '') => `<button class="vg-btn ${cls}" data-a="${a}" ${extra}>${label}</button>`;
const fact = (k: Dyn, v: Dyn) => `<div class="vg-fact"><span>${k}</span><div>${v}</div></div>`;
const toggle = (k: Dyn, on: Dyn) => `<button class="vg-tg${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-a="tg" data-k="${k}"><i></i></button>`;
const ticks = () => `<div class="vg-ticks" aria-label="Load over the last 24 hours">${LOAD.map((v: Dyn) => `<i style="height:${Math.round(v / 44 * 100)}%"></i>`).join('')}</div><div class="vg-tl"><span>24 hours ago</span><span>Now</span></div>`;
const choice = (a: Dyn, id: Dyn, ic: Dyn, t: Dyn, s: Dyn) => `<button class="vg-main vg-choice" data-a="${a}" data-id="${id}">${DEV[ic]}<span class="vg-t"><b>${t}</b><span>${s}</span></span><span class="vg-chev">${I.chev}</span></button>`;

/* ---------- pages, as sentences ---------- */
const PARTNAME: Record<string, Dyn> = { network: 'the network', speed: 'speed', servers: 'servers', storage: 'storage', integrations: 'services', ai: 'AI models', members: 'people', permissions: 'permissions', audit: 'the audit log', profile: 'your profile', notifications: 'notifications', security: 'sign-in', spend: 'spending', appearance: 'appearance', general: SPACE };
const PART: Record<string, Dyn> = { network: 'network', speed: 'speed', profile: 'profile', preferences: 'profile', notifications: 'notifications', security: 'security', general: 'general', members: 'members', ai: 'ai', servers: 'servers', storage: 'storage', integrations: 'integrations', permissions: 'permissions', audit: 'audit', spend: 'spend', appearance: 'appearance' };
const PAGE_NAME: Record<string, string> = { network: 'Network', speed: 'Speed', servers: 'Computers', storage: 'Storage and backup', integrations: 'Email and texts', ai: 'AI accounts', members: 'Team', permissions: 'Approvals', audit: 'Audit log', general: 'General', profile: 'Profile', notifications: 'Notifications', security: 'Sign-in', spend: 'Spend', appearance: 'Appearance' };
const lcFirst = (t: Dyn) => t.charAt(0).toLowerCase() + t.slice(1);
const L = (html: Dyn, cls = '') => `<p class="vs-l${cls ? ' ' + cls : ''}">${html}</p>`;
const pw = (text: Dyn, a: Dyn, attrs = '', cls = '') => `<button class="vs-w${cls ? ' ' + cls : ''}" data-a="${a}" ${attrs}>${text}</button>`;
const mword = (id: Dyn, o: Dyn = {}) => {
  const items = o.items || (id.startsWith('role-') ? ROLES.map((r: Dyn) => r[0]) : id.startsWith('alt-') ? INTEG.find((x: Dyn) => 'alt-' + x.id === id)!.alts : (MENUS[id] || []));
  const cur = o.cur != null ? o.cur : id.startsWith('role-') ? (S.roles[id] || o.def) : S.vals[id];
  const act = o.act || 'pick', shown = o.label || (o.lc ? lcFirst(cur) : cur);
  const pop = S.menu === id ? `<span data-closes='[data-a="menu"][data-m="${id}"]' class="vg-pop" role="menu">${items.map((it: Dyn) => `<button role="menuitemradio" aria-checked="${it === cur}" data-a="${act}" data-m="${id}" data-v="${E(it)}"><span class="tk">${it === cur ? I.check : ''}</span>${E(it)}</button>`).join('')}</span>` : '';
  return `<span class="vg-mw"><button class="vs-w" data-a="menu" data-m="${id}" aria-haspopup="menu" aria-expanded="${S.menu === id}">${E(shown)}</button>${pop}</span>`;
};
const inp = (k: Dyn, ph: Dyn, v: Dyn, type = 'text') => `<input class="vs-in" type="${type}" data-in="${k}" placeholder="${E(ph)}" value="${type === 'password' ? '' : E(v)}" spellcheck="false" autocomplete="off">`;
const cancelW = (a: Dyn) => ` ${pw('Cancel', a, '', 'q')}`;
const meter = (pct: Dyn, warn?: Dyn) => `<span class="vg-bar vs-meter${warn ? ' warn' : ''}"><i style="width:${pct}%"></i></span>`;
function setAwayFromSettings(on: Dyn) {
  const was = { away: S.nt.away, since: S.nt.since };
  S.nt.away = !!on; S.nt.since = on ? hhmm() : '';
  ctx.data.act(on ? 'settings.away-set' : 'settings.away-clear', {}).catch((e: unknown) => { Object.assign(S.nt, was); if (!gone && cur) render(cur.el, cur.opts); failed(e); });
  if (cur) { render(cur.el, cur.opts); emit(cur.opts, { type: 'away', on: S.nt.away, since: S.nt.since }); }
}

/* ---------- shell: one readable page ---------- */
const w = (t: Dyn, part: Dyn, focus?: Dyn, cls = '') => `<button class="vs-w${cls ? ' ' + cls : ''}${S.part === part && (!focus || S.open[focus]) ? ' on' : ''}" data-a="part" data-part="${part}"${focus ? ` data-focus="${focus}"` : ''} aria-expanded="${S.part === part && (!focus || !!S.open[focus])}">${E(t)}</button>`;
const plus = (part: Dyn, label: Dyn) => !SAMPLE && part !== 'ai' ? '' : `<button class="vs-plus" data-a="plus" data-part="${part}" aria-label="${label}" title="${label}">${I.plus}</button>`;
const joinAnd = (xs: Dyn) => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
function panel(part: Dyn) {
  const pg = (PAGES[part] || (() => pShort(part)))();
  const g = pg.warn ? ' a' : /fine|connected|Backed|Signed|Quiet|on\.|Northwind|Every one|ask|accounts|members|Light/.test(pg.state) ? ' g' : '';
  return `<div class="vs-panel" data-panel="${part}">${pg.body}<div class="vs-done"><button class="vs-w q" data-a="closepart">Done</button></div></div>`;
}
function render(el: Dyn, opts: Dyn) {
  sayWay(S.part && Object.hasOwn(PAGE_NAME, S.part) ? [{ id: S.part, name: PAGE_NAME[S.part]! }] : []);
  const sc = el.scrollTop;
  el.classList.toggle('has-part', !!S.part);
  const sv = svr(), names = sv.map((x: Dyn) => w(x.n, 'servers', x.id));
  const pay = INTEG.find((x: Dyn) => x.id === 'pay');
  const uc = (t: Dyn) => t.charAt(0).toUpperCase() + t.slice(1);
  const nm = (id: Dyn) => S.vals['alt-' + id] || INTEG.find((x: Dyn) => x.id === id)!.who;
  const live = (id: Dyn) => !S.integRem[id];
  const payWarn = pay!.warn && !S.renewed && live('pay');
  const svcs = (SAMPLE ? [['send'], ['phone'], ['voice'], ['pay']] : []).filter((x: Dyn) => live(x[0]));
  const integS = svcs.length ? svcs.map(([id]: Dyn) => `${w(nm(id), 'integrations', id, id === 'pay' && payWarn ? 'am' : '')}${id === 'pay' && payWarn ? ` (key ${w('expires in 6 days', 'integrations', 'pay', 'am')})` : ''}`).join(', ') : 'None connected';
  const dialP = ({ step: 'at every step', mile: 'at milestones', stuck: 'only when stuck' } as Dyn)[S.dial] || 'at milestones';
  const asksS = joinAnd(S.asks.map((x: Dyn) => w(lcFirst(x), 'permissions')));
  const others = PEOPLE.filter((p: Dyn) => !S.x.rmDone[p[0]]);
  const roleOf = (p: Dyn) => String(S.roles[ROLEVAL(p[0])] || p[3] || '').toLowerCase();
  const peopleS = others.map((p: Dyn) => `<span style="white-space:nowrap">${E(String(p[1]).split(' ')[0])}${roleOf(p) ? ` (${roleOf(p) === 'owner' ? 'owner' : w(roleOf(p), 'members')})` : ''}</span>`).join(', ') || 'Nobody yet';
  const nCount = others.length;
  const nn = S.vals['no-need'], nph = nn === 'Email only' ? 'email' : 'phone after 20 minutes';
  const disk = (k: Dyn) => (S.vals[k] === 'Studio Mac mini disk' ? 'this disk' : S.vals[k]);
  if (!SAMPLE && (!S.part || S.part === 'ai')) { aiUsage.need(); if (S.ai.live) S.ai.order = arrange(S.ai.order, S.ai.accts, S.ai.live.order); }
  if (!SAMPLE && !S.part) needDisk();
  const used = weekUsed(S.ai, SAMPLE);
  const aiNames = S.ai.order.map((id: Dyn) => w(S.ai.accts[id].n, 'ai', 'acc-' + id)).join(SAMPLE ? ', then ' : ', ');
  const sent = (part: Dyn, name: Dyn, html: Dyn) => { const m = html.match(/<button class="vs-plus"[\s\S]*?<\/button>/); const pl = m ? m[0] : ''; if (m) html = html.replace(m[0], ''); return `<p class="vs-s${S.part === part ? ' on' : ''}"><b class="vs-nm">${name}</b><span class="vs-st">${html}</span><span class="vs-pc">${pl}</span></p>${S.part === part ? panel(part) : ''}`; };
  const north = [
    sent('servers', 'Computers', `${sv.length ? `${joinAnd(names)}. ${sv.length === 1 ? 'Fine' : sv.length === 2 ? 'Both fine' : 'All fine'}.` : SAMPLE ? 'No computer added yet.' : `${w('Your computers', 'servers')}.`}${plus('servers', 'Add a computer')}`),
    sent('storage', 'Storage and backup', SAMPLE ? `${w(uc(disk('k-files')), 'storage')}. Nightly to ${w(disk('k-back'), 'storage')}.${plus('storage', 'Add a backup place')}` : `${w('Backups and export', 'storage')}.${diskFree ? ` ${diskFree} free on the server.` : ''}`),
    sent('ai', 'AI accounts', `${aiNames ? `${aiNames}. ${w(used !== null ? `${used}% used this week` : SAMPLE ? 'Usage this week' : 'Usage', 'ai', 'usage')}.` : SAMPLE || (D as Dyn).AIREAD ? 'None connected yet.' : 'Could not be loaded.'}${plus('ai', 'Add an AI account')}`),
    SAMPLE ? '' : sent('privacy', 'Privacy', privacy.line()),
    sent('integrations', 'Email and texts', `${SAMPLE ? `${integS}.` : `${w('Services and tools', 'integrations')}.`}${plus('integrations', 'Add a provider')}`),
    sent('permissions', 'Approvals', SAMPLE ? `Ask before ${asksS}. Check in ${w(dialP, 'permissions')}.` : `${w('What agents ask first', 'permissions')}.`),
    SAMPLE ? '' : sent('spend', 'Spend', `${w('This month and limits', 'spend')}.`),
    SAMPLE ? '' : sent('network', 'Network', `${w('Address and services', 'network')}.`),
    SAMPLE ? '' : sent('speed', 'Speed', `${w('How fast things are', 'speed')}.`),
    sent('members', 'Team', (!SAMPLE && !nCount ? `${w('Nobody to show yet', 'members')}.` : `${w(nCount === 1 ? '1 person' : nCount + ' people', 'members')}${SAMPLE ? `, ${w('4 agents', 'members')}` : ''}. ${peopleS}.${S.invN ? ` ${S.invN} invited.` : ''}${plus('members', 'Add a person')}`) + (SAMPLE ? '' : ' <button class="vs-w" data-a="team">Your agents</button>.')),
    sent('general', 'General', `${SAMPLE ? `${w(S.vals['ge-zone'], 'general')}, week starts ${w(S.vals['ge-week'], 'general')}` : w(LICENSE && LICENSE.state === 'free' ? 'Name' : 'Name and license', 'general')}.${LICENSE && LICENSE.state !== 'free' && !(LICENSE.state === 'grace' && !LICENSE.customer) ? ` License ${w(({ active: 'active', grace: 'in grace', lapsed: 'lapsed', none: 'not set up', dev: 'for development' } as Dyn)[LICENSE.state] ?? LICENSE.state, 'general')}.` : ''}`),
    `<p class="vs-s"><b class="vs-nm">Ready-made</b><span class="vs-st">${pw('Add agents, forms and tables', 'kits')} for your kind of work.</span><span class="vs-pc"></span></p>`,
    sent('audit', 'Audit log', `${w('Open the record', 'audit')}.`),
  ].join('');
  const you = [
    sent('profile', 'Profile', SAMPLE ? `${w(ME, 'profile')}, on ${w('this Mac', 'security')} and ${w('an iPhone', 'security')}.` : `${w(ME === 'you' ? 'Your profile' : ME, 'profile')}.`),
    sent('notifications', 'Notifications', !SAMPLE ? `${w(S.nt.away ? 'Away since ' + S.nt.since : 'Here', 'notifications')}.` : `${S.nt.away ? 'Away since ' + S.nt.since + '. ' : ''}Here: ${mword('nt-when')}. Away: ${w('urgent only', 'notifications', 'urgent')}, grouped. Away ${mword('nt-idle', { label: S.vals['nt-idle'] === 'never' ? 'only by the switch' : 'after ' + S.vals['nt-idle'] + ' idle' })}.${plus('notifications', 'Add an urgent rule')}`),
    SAMPLE ? `<p class="vs-s"><b class="vs-nm">Appearance</b><span class="vs-st">${pw(S.vals['pr-look'] || 'Match my Mac', 'yours')}, default size.</span><span class="vs-pc"></span></p>` : sent('appearance', 'Appearance', `${w('Colours and text size', 'appearance')}.`),
    SAMPLE ? '' : `<p class="vs-s"><b class="vs-nm">Tasks</b><span class="vs-st">${pw('Yours, and what you gave to others', 'tasks')}.</span><span class="vs-pc"></span></p>`,
    sent('security', 'Sign-in', `${w(!SAMPLE ? 'Password and devices' : S.vals['sg-how'] === 'your company login' ? 'Your company login and a passkey' : 'A password and a passkey', 'security')}.`),
  ].join('');
  el.setAttribute('data-page', S.part || 'home');
  const card = (LICENSE && LICENSE.notice && LICENSE.state !== 'active' ? `<div class="vg-card"><div class="vg-card-t">${E(LICENSE.notice)}</div></div>` : '') + (S.say && SAMPLE ? `<div class="vg-card"><div class="vg-card-t"><b>Vyre can do this:</b> add the bucket to Storage and move Backups to it. ${pw('Review', 'review')}</div></div>` : '');
  adding.keep();
  el.innerHTML = S.part === 'ai' ? `<main class="vg-page vs-page"><div data-panel="ai">${PAGES['ai']!().body /* standard-ok: every value in these strings is escaped where it is put in (esc, cleanDeep) */}</div></main>` : `<main class="vg-page vs-page">${card /* standard-ok: every value in these strings is escaped where it is put in (esc, cleanDeep) */}
    <section class="vs-blk"><h2 class="vs-h">${E(SPACE)}</h2>${north}</section>
    <section class="vs-blk"><h2 class="vs-h">You</h2>${you}</section>${SAMPLE ? "" : oldPages()}</main>`;
  iconize(el);
  adding.mount(el, S.ai.who === 'everyone', S.ai.pick);
  el.scrollTop = sc;
  const vf = (globalThis as Dyn).VyFaces; if (vf && vf.scan) vf.scan(el);
  // The word an open menu belongs to takes the focus: a key is only heard while the focus is inside the page.
  const word = el.querySelector('.vg-pop')?.previousElementSibling; if (word) word.focus({ preventScroll: true });
}

/* what the new screens have no place for yet is opened on its old page, with the way back there (apps/app/src/v2/front.ts) */
/** The Console is not offered to somebody who may not open it, and on a phone, where it does not open, it says so instead of linking there. */
const oldPages = (): string => {
  const phone = isPhoneWidth((globalThis as Dyn).innerWidth || 0);
  if (!(ctx.may?.("console.access") ?? true)) return "";
  return `<section class="vs-blk"><h2 class="vs-h">On the old pages</h2>${[["console", "Console", "Keys for everyone, computers and security."]]
    .map(([at, name, say]) => {
      const away = at === "console" && phone;
      return `<p class="vs-s"><b class="vs-nm">${away ? name : `<a href="/${at}?old" style="color:inherit">${name}</a>`}</b><span class="vs-st">${say}${away ? " Use it from your computer." : ""}</span><span class="vs-pc"></span></p>`;
    })
    .join("")}</section>`;
};

/* ---------- start tokens and timers ---------- */
function applyStart(opts: Dyn) {
  const t = tokens(opts), key = t.join(',');
  if (S.applied.k === key) return; S.applied.k = key;
  const pg = tok(t, 'page'); S.part = pg && pg !== true && Object.hasOwn(PART, pg) ? PART[pg] : null; S.page = S.part || 'home';
  S.say = !!tok(t, 'say');
  { const av = tok(t, 'away') ?? ((D as Dyn).AWAY == null ? null : hhmm((D as Dyn).AWAY)); S.nt.away = !!av; S.nt.since = av ? (av === true ? (SAMPLE ? '13:46' : hhmm()) : av) : ''; }
  const o = tok(t, 'open'); if (o && o !== true) { S.open[o] = true; if (!S.part) S.part = INTEG.some((x: Dyn) => x.id === o) ? 'integrations' : 'servers'; }
  const add = tok(t, 'add');
  if (add) {
    if (S.part === 'servers') S.addS = add === true ? true : add;
    if (S.part === 'storage') S.addT = add === true ? true : add;
  }
  if (tok(t, 'joined')) { S.part = 'servers'; S.addS = 'own'; S.own.joined = true; }
  if (tok(t, 'setup')) { S.part = 'servers'; const v = tok(t, 'setup'); startSetup('Office Mac Studio', v === 'done' ? SETUP_LINES.length : 2); }
  if (tok(t, 'dc')) S.integRem.x = false;
  if (tok(t, 'license')) S.x.lic.open = true;
  const X: Record<string, Dyn> = { tools: 'integrations', github: 'integrations', keys: 'integrations', prefs: 'profile', memory: 'profile', copy: 'general', remove: 'members', teams: 'members', signin: 'security', policy: 'ai', export: 'storage' };
  S.focus = null;
  Object.keys(X).forEach((k: Dyn) => { if (tok(t, k)) { S.part = X[k]; S.page = S.part; S.focus = k; } });
  const f = S.focus, x = S.x;
  if (f === 'tools') { x.toolSel = 'cc'; } if (f === 'github') x.ghOpen = true; if (f === 'keys') x.keysOpen = true; if (f === 'prefs') x.kb = true;
  if (f === 'copy') x.copy = 'review'; if (f === 'remove') x.rm = { id: 'sam' }; if (f === 'teams') x.teamOpen = 'outreach'; if (f === 'export') x.ex = 'review';
}
function startSetup(name: Dyn, from = 0) {
  const s = S.setup = { name, stage: still() ? Math.max(from, from === 0 ? SETUP_LINES.length : from) : from };
  S.addS = null;
  if (still() || from >= SETUP_LINES.length) return;
  const step = () => later(() => { if (S.setup === s && s.stage < SETUP_LINES.length) { s.stage++; if (cur) render(cur.el, cur.opts); if (s.stage < SETUP_LINES.length) step(); } }, 1000);
  step();
}
function waitOwn() {
  if (still() || S.own.joined) return;
  const k = S.own; later(() => { if (S.addS === 'own' && !k.joined) { k.joined = true; if (cur) render(cur.el, cur.opts); } }, 4500);
}
/** Everything the person does is told to the shell (onAction, as in the prototype) and then done through the data door: act('settings.<type>'). */
function emit(opts: Dyn, a: Dyn) { if (opts.onAction) opts.onAction(a); ctx.data.act('settings.' + a.type, a).catch(failed); }
const people = makePeople({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, menuOpen: (k: string) => S.menu === k, closeMenu: () => { S.menu = null; }, after: (ms: number, fn: () => void) => clock.after(ms, fn), now: () => clock.now(), copied: (k: string) => S.copied === k,
  tell: (a: Dyn) => { if (opts.onAction) opts.onAction(a); }, reload: () => { void roles.load(); void teams.load(); void backups.load(); void cloud.load(); void numbers.load(); void spend.load(); void general.load(); void network.load(); void privacy.load(); void speed.load(); void look.load(); void zip.load(); void keeping.load(); void erasing.load(); void chats.load(); void computers.load(); void services.load(); void messaging.load(); void mine.load(); void outside.load(); }, nonce: idem, space: () => SPACE, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]), fmtAt, PEOPLE });
const redrawNow = (): void => { if (!gone && cur) render(cur.el, cur.opts); };
const aiUsage = makeAiUsage({ get: (q) => ctx.data.get(q), ai: () => S.ai, redraw: redrawNow });
let diskFree = '', diskAsked = false;
function needDisk(): void {
  if (diskAsked) return;
  diskAsked = true;
  // no answer, or a person who may not ask: the sentence keeps its words without a number
  void ask('settings.disk').then((v: Dyn) => { if (typeof v?.freeBytes !== 'number') return; diskFree = `${Math.floor(v.freeBytes / 1e9)} GB`; redrawNow(); });
}
/** The drag and the arrow keys: the order is the person's own, saved where the model picker reads it. */
function moveAccount(from: number, to: number): void {
  const a = S.ai, ord = a.order, was = [...ord];
  ord.splice(to, 0, ord.splice(from, 1)[0]);
  if (SAMPLE) { redrawNow(); if (cur) emit(cur.opts, { type: 'set', id: 'ai-order', value: ord.join(',') }); return; }
  const shown: string[] = ord.map((id: Dyn) => refOf(a.accts[id])).filter(Boolean), before: string[] = a.live?.order ?? [];
  const accountOrder = [...shown, ...before.filter((r) => !shown.includes(r))];
  if (a.live) a.live.order = accountOrder;
  redrawNow();
  void ctx.data.act('ai.defaults-set', { accountOrder }).catch((e: unknown) => { a.order = was; if (a.live) a.live.order = before; a.note = refused('The order was not saved.', e); redrawNow(); });
}
const adding = makeAddAccount({
  call: (cap: string, input: unknown) => ctx.data.act('signin.' + cap, input),
  after: (ms: number, fn: () => void) => later(fn, ms),
  done: () => { if (gone || !cur) return; S.ai.add = false; S.ai.who = null; S.ai.note = 'Added.'; const o = cur.opts, el = cur.el, redraw = (): void => { if (!gone) render(el, o); }; redraw(); ctx.data.get('settings.providers').then((v: Dyn) => { const ai = aiFromProviders(v ? cleanDeep(v) : null); if (ai) { S.ai.order = ai.order; S.ai.accts = ai.accts; } redraw(); emit(o, { type: 'added', id: 'ai' }); }).catch(failed); },
});
endAdding = adding.close;
const roles = makeRoles({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const teams = makeTeams({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const chats = makeChats({ ask, now: () => clock.now(), act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]) });
const zip = makeExport({ ask, later, gone: () => gone, host: () => cur?.el, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]) });
const draw = { ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, fmtAt, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) };
const keeping = makeKeeping(draw);
const erasing = makeErasing({ ...draw, later, gone: () => gone, now: () => clock.now() });
const backups = makeBackups({ look: (q: string, i: unknown) => ctx.data.get(q, i), ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, fmtAt, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const cloud = makeCloud({ ...draw, look: (q: string, i: unknown) => ctx.data.get(q, i) });
const numbers = makeNumbers({ ...draw, look: (q: string, i: unknown) => ctx.data.get(q, i) });
const look = makeAppearance({ ask, tell: (a: Dyn) => { if (opts.onAction) opts.onAction(a); }, redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]) });
const spend = makeSpend({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const general = makeGeneral({ ask, now: () => clock.now(), act: (a: string, i: unknown) => ctx.data.act(a, i), copy: (t: string) => (ctx.copy ? ctx.copy(t) : ctx.data.act("settings.clipboard", { text: t })), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const network = makeNetwork({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const messaging = makeMessaging({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]) });
const privacy = makePrivacy({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]) });
const speed = makeSpeed({ ask, redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]) });
const notify = makeNotify({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]) });
const own = makeOwnParts({ ask, now: () => clock.now(), copy: (t: string) => (ctx.copy ? ctx.copy(t) : ctx.data.act('settings.clipboard', { text: t })), act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, fmtAt, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2], x[3]) }, OWN_PARTS);
const computers = makeComputers({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, now: () => clock.now(), later, still, copied: (k: string) => S.copied === k, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const services = makeServices({ get: (q: string, i?: unknown) => ctx.data.get(q, i), act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const mine = makeThisComputer({ look: (q: string, x: unknown) => ctx.data.get(q, x), act: (a: string, x: unknown) => ctx.data.act(a, x), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, nonce: idem, space: () => SPACE, later, still, shown: () => S.part === 'servers', gone: () => gone, copied: (k: string) => S.copied === k, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]), inp: (...x: Dyn[]) => inp(x[0], x[1], x[2]) });
const outside = makeOutside({ ask, act: (a: string, i: unknown) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, fmtAt: (t: number) => fmtAt(t), copied: (k: string) => S.copied === k, L: (t: string, cls?: string) => L(t, cls), pw: (...x: Dyn[]) => pw(x[0], x[1], x[2], x[3]), btn: (...x: Dyn[]) => btn(x[0], x[1], x[2], x[3]) });
const github = makeGithub({ get: (q) => ctx.data.get(q), act: (a, i) => ctx.data.act(a, i), redraw: () => { if (!gone && cur) render(cur.el, cur.opts); }, space: () => SPACE, fmtAt: (at) => fmtAt(at), L: (t, cls) => L(t, cls), pw: (t, a, attrs, cls) => pw(t, a, attrs, cls), btn: (t, a, attrs, cls) => btn(t, a, attrs, cls), row: (o) => row(o), list: (r) => list(r), sec: (t, b, n) => sec(t, b, n), menu: (id, items, cur, act) => mword(id, { items, cur, act }) });
const { pServers, addBody, setupBlock, exportBlock, pStorage, addTBody, INTLINE, FIRST, undoW, ordered, toolsBlock, githubBlock, keysBlock, pIntegrations, policyBlock, GRIP, addAcct, moveFirst, ntPanel, pAI, rmBlock, teamsBlock, pMembers, pPerms, pShort, interpret, PAGES } = makePartsPages({ numbers, own, github, mine, network, speed, general, notify, spend, look, outside, computers, services, messaging, people, roles, teams, backups, cloud, zip, chats, keeping, erasing, mayManage: () => ctx.may?.("console.access") ?? true, personal: () => personalSpace(ctx.older), AGENTS: (D as Dyn).AGENTS, AGENT_NAMES: (D as Dyn).AGENT_NAMES, CHAT_NAMES: (D as Dyn).CHAT_NAMES, AIREAD: (D as Dyn).AIREAD, SPACE, LICENSE, ME, MEID, TOOLS, clock, fmtAt, LONG_PROJECTS, AG, AGROLE, AIPROV, DEF, DIAL, I, INTEG, L, MCPS, MENUS, NAME, NT_RULES, ORDER, P, PART, PARTNAME, PEOPLE, POL, PROVIDERS, REPOS, RMDATA, ROLES, ROLEVAL, S, SAMPLE, SETUP_LINES, SIZES, VAULT_KEYS, btn, cancelW, face, inp, joinAnd, list, meter, mword, on, pw, setAwayFromSettings, svr, ticks });
const { reveal, ICONS, iconize } = makePartsIcons({ P });
const lastKey = { v: '' };
{
  el.classList.add('v2', 'v2-settings'); el.setAttribute('data-theme', opts.theme === 'dark' ? 'dark' : 'light'); el.classList.toggle('dark', opts.theme === 'dark');
  applyStart(opts);
  if (!SAMPLE && hasGithubReturn()) { S.part = S.page = 'integrations'; S.focus = 'github'; }
  cur = { el, opts };
  render(el, opts);
  if (!SAMPLE) { void people.load(); void notify.load(); }
  if (S.part) reveal(el);
  const O = () => opts, R = () => { cur = { el, opts: O() }; render(el, O()); };
  const arm = (key: Dyn) => { S.x.exp[key] = false; if (!still()) later(() => { S.x.exp[key] = true; if (cur && cur.el === el) R(); }, 30000); };
  const refreshAi = (v: Dyn): void => { const ai = aiFromProviders(v ? cleanDeep(v) : null); if (ai) { S.ai.order = ai.order; S.ai.accts = ai.accts; } };
  /** One look at the sign-in started from an account row; the app's own check says waiting, done or why not. A pasted code goes with it. */
  const pollAgain = (sh: Dyn, now?: boolean) => {
    const go = () => {
      if (S.ai.sign !== sh || !sh.flow) return;
      ctx.data.get('sys.sign-in.check', { flowId: sh.flow.flowId, ...(sh.code ? { code: sh.code } : {}) }).then((r: Dyn) => {
        if (S.ai.sign !== sh) return;
        if (r && r.state === 'done') {
          const n = S.ai.accts[sh.id]?.n;
          S.ai.sign = null; sh.code = '';
          ctx.data.get('settings.providers').then((v: Dyn) => { refreshAi(v); S.ai.note = n ? `Signed in to ${n} again.` : 'Signed in.'; R(); }).catch(failed);
          return;
        }
        pollAgain(sh);
      }).catch((e: Dyn) => { if (S.ai.sign !== sh) return; if (e && e.code === 'validation.precondition_failed') { pollAgain(sh); return; } sh.err = plainLine(e); R(); });
    };
    if (now) go(); else later(go, 3000);
  };
  /** Start a sign-in from the AI accounts page; the existing check finishes it and refreshes the list. */
  const beginSign = (provider: Dyn, id: Dyn) => {
    const sh: Dyn = S.ai.sign = { id, href: null, flow: null, code: '', err: '' };
    S.ai.rep = null; S.ai.ren = null; S.ai.add = false; S.ai.prov = null; R();
    if (SAMPLE) { sh.err = 'Signing in from here does not work.'; R(); return; }
    ctx.data.act('sys.sign-in', { provider, idempotencyKey: 'again-' + (id || 'add') + '-' + clock.now() }).then((f: Dyn) => {
      if (S.ai.sign !== sh) return;
      if (!f || typeof f !== 'object' || !f.flowId) { sh.err = 'Could not start the sign-in.'; R(); return; }
      sh.href = safeHttps(f.url);
      sh.flow = { flowId: String(f.flowId), userCode: typeof f.userCode === 'string' ? f.userCode : '', needsCode: f.needsCode === true };
      R();
      if (!sh.flow.needsCode) pollAgain(sh);
    }).catch((e: Dyn) => { if (S.ai.sign !== sh) return; sh.err = plainLine(e); R(); });
  };
  const X = (n: Dyn, b: Dyn, o: Dyn) => {
    const x = S.x, id = b.dataset.id;
    if (n === 'tool') x.toolSel = x.toolSel === id ? null : id;
    else if (n === 'licopen') x.lic.open = true;
    else if (n === 'licfile') { const pick = (ctx as Dyn).pickFile; if (!pick) return; x.lic.err = ''; pick({ accept: '.lic,.txt', multiple: false }).then((fs: Dyn) => (fs && fs[0] ? fs[0].text() : null)).then((text: Dyn) => (text == null ? null : ctx.data.act('settings.license-install', { file: text }).then(() => ask('settings.license')).then((v: Dyn) => { if (v && LICENSE) Object.assign(LICENSE, cleanDeep(v)); x.lic = { open: false, code: '', err: '', busy: false }; R(); void people.load(); fileWaiting(); emit(o, { type: 'license-activated' }); }))).catch((e: Dyn) => { x.lic.err = String((e && (e.sentence || e.message)) || 'That did not work.'); R(); }); return; }
    else if (n === 'licx') x.lic = { open: false, code: '', err: '', busy: false };
    else if (n === 'licgo') { const code = String(x.lic.code || '').trim(); if (!code) return; x.lic.code = ''; if (!LICENSE_SHAPE.test(code)) { x.lic.err = BAD_LICENSE_CODE; R(); return; } x.lic.busy = true; x.lic.err = ''; ctx.data.act('settings.license-activate', { code }).then(() => ask('settings.license')).then((v: Dyn) => { if (v && LICENSE) Object.assign(LICENSE, cleanDeep(v)); x.lic = { open: false, code: '', err: '', busy: false }; R(); void people.load(); fileWaiting(); emit(o, { type: 'license-activated' }); }).catch((e: Dyn) => { x.lic.busy = false; x.lic.err = String((e && (e.sentence || e.message)) || 'That did not work.'); R(); }); return; }
    else if (n === 'setuprenew' || n === 'setupagain') { if (!SAMPLE) { outside.press('renew', String(id)); return; } const t = TOOLS.find((q: Dyn) => q.id === id); if (!t) return; ctx.data.act('settings.setup-set', { agentId: id, setup: true }).then((r: Dyn) => { if (r && typeof r.expiresAt === 'number') { t.setupExpiresAt = r.expiresAt; t.setupEnded = false; } R(); emit(o, { type: 'setup-renewed', id }); }).catch(failed); return; }
    else if (n === 'toolgone') { x.gone[id] = true; x.toolSel = null; emit(o, { type: 'disconnected', id }); }
    else if (n === 'toolrev') x.pend = 'review';
    else if (n === 'toolallow') { x.pend = 'allowed'; arm('tool'); emit(o, { type: 'allowed', id: 'cursor-sam' }); }
    else if (n === 'toolno') x.pend = 'no';
    else if (n === 'toolundo') x.pend = 'ask';
    else if (n === 'gh') x.ghOpen = !x.ghOpen;
    else if (n === 'ghx') x.ghOpen = false;
    else if (n === 'pr') { if (o.onOpen) o.onOpen({ kind: 'note', id }); return; }
    else if (n === 'keys') x.keysOpen = !x.keysOpen;
    else if (n === 'keynew') { x.keyForm = true; x.keyNew = null; }
    else if (n === 'keyformx') { x.keyForm = false; x.keyName = ''; }
    else if (n === 'keymake') { const nm = x.keyName.trim() || 'Nightly report'; const k = { id: 'k' + (x.keys.length + 1), n: nm, may: S.vals['k-may'], made: 'Today', used: 'Not used yet' }; x.keys.push(k); x.keyNew = k.id; x.keyForm = false; x.keyName = ''; emit(o, { type: 'key-made', id: k.id }); }
    else if (n === 'keydone') x.keyNew = null;
    else if (n === 'keyrev') x.keyRev = id;
    else if (n === 'keyrevx') x.keyRev = null;
    else if (n === 'keyrevgo') { x.keyGone[id] = true; x.keyRev = null; arm('key' + id); emit(o, { type: 'key-revoked', id }); }
    else if (n === 'keyundo') { x.keyGone[id] = false; }
    else if (n === 'kb') x.kb = !x.kb;
    else if (n === 'cprev') x.copy = 'review';
    else if (n === 'cpx') x.copy = null;
    else if (n === 'cpgo') { x.copy = 'done'; arm('cp'); emit(o, { type: 'copied', id: S.vals['cp-from'] }); }
    else if (n === 'cpundo') x.copy = 'review';
    else if (n === 'rm') x.rm = { id };
    else if (n === 'rmx') x.rm = null;
    else if (n === 'rmgo') { x.rmDone[id] = true; x.rm = null; arm('rm' + id); emit(o, { type: 'member-removed', id }); }
    else if (n === 'rmundo') x.rmDone[id] = false;
    else if (n === 'team') x.teamOpen = x.teamOpen === id ? null : id;
    else if (n === 'tm') { const t = x.teams.find((q: Dyn) => q.id === b.dataset.t), p = b.dataset.p; t.m = t.m.includes(p) ? t.m.filter((q: Dyn) => q !== p) : t.m.concat(p); }
    else if (n === 'teamnew') x.teamForm = true;
    else if (n === 'teamformx') { x.teamForm = false; x.teamName = ''; }
    else if (n === 'teammake') { const nm = x.teamName.trim() || 'Finance'; const t = { id: nm.toLowerCase().replace(/\W+/g, '-'), n: nm, m: [] }; x.teams.push(t); x.teamOpen = t.id; x.teamForm = false; x.teamName = ''; emit(o, { type: 'team-made', id: t.id }); }
    else if (n === 'exrev') x.ex = 'review';
    else if (n === 'exx') x.ex = null;
    else if (n === 'exgo') { x.ex = 'done'; arm('ex'); emit(o, { type: 'export-started', id: S.vals['ex-who'] }); }
    else if (n === 'exundo') x.ex = 'review';
    else if (n === 'polundo') POL.forEach((k: Dyn) => { S.vals[k] = DEF[k]; });
    else if (n === 'aiacc') { x.aiAcc = true; S.focus = null; }
    R();
  };
  const setPart = (p: Dyn) => { S.part = p; S.menu = null; S.conf = null; R(); if (p) reveal(el); emit(O(), { type: 'page', id: p || 'home' }); };
  on('click', (e: Dyn) => {
    const b = e.target.closest('[data-a]');
    if (S.menu && !e.target.closest('.vg-mw')) { S.menu = null; if (!b) { R(); return; } }
    if (!b || !el.contains(b)) return;
    const a = b.dataset.a, id = b.dataset.id, o = O();
    if (a.startsWith('x-')) { X(a.slice(2), b, o); return; }
    if (a === 'tm-license') { S.x.lic.open = true; setPart('general'); return; }
    if (a.startsWith('rl-')) { roles.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('nf-')) { notify.press(a.slice(3), String(id ?? '')); return; }
    if (own.press(String(a ?? ''), String(id ?? ''))) return;
    if (a.startsWith('nm-')) { numbers.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('cl-')) { cloud.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('bk-')) { backups.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('gn-')) { general.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('nw-')) { network.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('msg-')) { messaging.press(a.slice(4)); return; }
    if (a.startsWith('pv-')) { privacy.press(a.slice(3)); return; }
    if (a.startsWith('spd-')) { speed.press(a.slice(4), String(id ?? '')); return; }
    if (a.startsWith('tc-')) { mine.press(a.slice(3)); return; }
    if (a.startsWith('sp-')) { spend.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('ap-')) { look.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('kp-')) { keeping.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('wp-')) { erasing.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('zip-')) { zip.press(a.slice(4)); return; }
    if (a.startsWith('oc-')) { chats.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('ot-')) { outside.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('cn-')) { services.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('sv-')) { computers.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('gh-')) { S.menu = null; github.press(a.slice(3), String(b.dataset.m ?? id ?? ''), String(b.dataset.v ?? '')); R(); return; }
    if (a.startsWith('tg-')) { teams.press(a.slice(3), String(id ?? '')); return; }
    if (a.startsWith('tm-')) { people.press(a.slice(3), String(id ?? ''), String(b.dataset.v ?? '')); return; }
    if (a === 'part') { S.focus = null; const p = b.dataset.part, f = b.dataset.focus; if (S.part === p && (!f || S.open[f])) { setPart(null); } else { if (f) S.open[f] = true; if (S.part === p) R(); else setPart(p); } }
    else if (a === 'plus') { const p = b.dataset.part; if (p === 'notifications') { S.nt.hint = true; } else if (p === 'ai') { S.ai.add = true; S.ai.prov = null; S.ai.who = null; } else if (p === 'servers') S.addS = true; else if (p === 'storage') { S.addT = true; S.storeDone = null; } else if (p === 'integrations') S.integAdd = true; else if (p === 'members') S.inv = true; if (S.part === p) R(); else setPart(p); }
    else if (a === 'closepart') setPart(null)
    else if (a === 'menu') { S.menu = S.menu === b.dataset.m ? null : b.dataset.m; R(); }
    else if (a === 'pick') { const m = b.dataset.m; const before = S.vals[m]; if (m.startsWith('role-')) S.roles[m] = b.dataset.v; else S.vals[m] = b.dataset.v; S.menu = null; S.ckNote = ''; R(); emit(o, { type: 'set', id: m, value: b.dataset.v }); if (m === 'lt-space' || m.startsWith('lt-p-')) { const v = String(b.dataset.v), n = /^after (\d+) steps$/.exec(v); ctx.data.act('settings.checkpoint-set', { scope: m === 'lt-space' ? 'space' : 'project', ...(m === 'lt-space' ? {} : { scopeId: m.slice(5) }), ...(v === 'as the Space does' ? { clear: true } : v === 'never' ? { off: true } : n ? { steps: Number(n[1]) } : {}) }).catch((e) => { S.vals[m] = before; S.ckNote = refused('Not changed.', e); R(); }); } }
    else if (a === 'pickprov') { S.cloud.prov = b.dataset.v; S.menu = null; R(); }
    else if (a === 'pickrentkey') { S.rent.key = b.dataset.v; S.menu = null; R(); }
    else if (a === 'pickbkey') { S.bucket.key = b.dataset.v; S.menu = null; R(); }
    else if (a === 'srv' || a === 'int') { S.open[id] = !S.open[id]; S.conf = null; R(); }
    else if (a === 'mkmain') { S.mainId = id; S.servers.forEach((s: Dyn) => { s.sub = s.id === id ? 'Main computer, always on' : 'Helps while it is awake'; }); S.conf = null; R(); emit(o, { type: 'main', id }); }
    else if (a === 'rm') { S.conf = 'rm-' + id; R(); }
    else if (a === 'rmgo') { S.servers = S.servers.filter((s: Dyn) => s.id !== id); S.conf = null; R(); emit(o, { type: 'removed', id }); }
    else if (a === 'noconf') { S.conf = null; R(); }
    else if (a === 'addS') { S.addS = true; R(); }
    else if (a === 'addx') { S.addS = null; R(); }
    else if (a === 'addpick') { S.addS = id; R(); if (id === 'own') waitOwn(); }
    else if (a === 'approve') { S.own.joined = false; startSetup('Office Mac Studio'); R(); emit(o, { type: 'approved', id: 'office' }); }
    else if (a === 'size') { S.cloud.size = id; R(); }
    else if (a === 'createcloud') { startSetup('New ' + S.cloud.prov + ' server'); R(); emit(o, { type: 'created', id: 'cloud' }); }
    else if (a === 'addrent') { startSetup(S.rent.addr.trim() || 'server.example.com'); R(); emit(o, { type: 'created', id: 'rent' }); }
    else if (a === 'setupdone') { const nm = S.setup.name; S.servers.push({ id: 'n' + S.servers.length, n: nm, ic: nm.startsWith('Office') ? 'studio' : 'cloud', sub: 'Helps when awake', use: 6, spec: nm.startsWith('Office') ? '12 cores, 64 GB' : SIZES.find((x: Dyn) => x[0] === S.cloud.size)![2], runs: [`${CastName("rook")}`], awake: true }); S.setup = null; S.own.joined = false; R(); emit(o, { type: 'added', id: nm }); }
    else if (a === 'addT') { S.addT = true; S.storeDone = null; R(); }
    else if (a === 'addTx') { S.addT = null; S.storeDone = null; R(); }
    else if (a === 'addTpick') { S.addT = id; S.storeDone = null; R(); }
    else if (a === 'addbucket') { if (!S.bucket.name.trim()) S.bucket.name = 'northwind-backups'; S.storeDone = `Tested. Vyre wrote one small file to ${S.bucket.name.trim()} and read it back.`; R(); emit(o, { type: 'tested', id: 'bucket' }); }
    else if (a === 'addother') { S.storeDone = b.dataset.msg; R(); emit(o, { type: 'tested', id: S.addT }); }
    else if (a === 'storedone') { if (S.addT === 'bucket') { S.usedBucket = true; MENUS['k-back'].unshift(S.bucket.name); S.vals['k-back'] = S.bucket.name; } S.addT = null; S.storeDone = null; R(); emit(o, { type: 'added', id: 'storage' }); }
    else if (a === 'mounts') { if (o.onOpen) o.onOpen({ kind: 'data', id: 'mounts' }); }
    else if (a === 'review') { S.say = false; S.q = ''; S.addT = 'bucket'; S.storeDone = null; S.part = 'storage'; R(); emit(o, { type: 'page', id: 'storage' }); }
    else if (a === 'integadd') { S.integAdd = true; R(); const i = el.querySelector('[data-in=integq]'); i && i.focus(); }
    else if (a === 'integx') { S.integAdd = false; S.integQ = ''; R(); }
    else if (a === 'integGo') { const q = S.integQ.trim() || 'Linear'; const nm = /^sk-|^[a-z0-9_-]{24,}$/i.test(q) ? 'Linear' : q.charAt(0).toUpperCase() + q.slice(1); S.integDone = { job: 'Tasks and planning', who: nm }; S.integAdd = false; S.integQ = ''; R(); emit(o, { type: 'connected', id: nm }); }
    else if (a === 'renew') { S.renewed = true; INTEG.find((x: Dyn) => x.id === 'pay')!.sub = 'Renewed. The key is good for a year'; INTEG.find((x: Dyn) => x.id === 'pay')!.warn = false; INTEG.find((x: Dyn) => x.id === 'pay')!.renew = false; R(); emit(o, { type: 'renewed', id: 'pay' }); }
    else if (a === 'dc') { S.conf = 'dc-' + id; R(); }
    else if (a === 'dcgo') { S.integRem[id] = true; S.conf = null; S.open[id] = false; R(); emit(o, { type: 'disconnected', id }); }
    else if (a === 'tasks') { if (o.onOpen) o.onOpen({ kind: 'tasks' }); }
    else if (a === 'kits') { if (o.onOpen) o.onOpen({ kind: 'kits' }); }
    else if (a === 'apps') { if (o.onOpen) o.onOpen({ kind: 'apps' }); }
    else if (a === 'team') { if (o.onOpen) o.onOpen({ kind: 'team' }); }
    else if (a === 'intall') { S.intAll = true; R(); }
    else if (a === 'mcp') { S.mcp = !S.mcp; R(); }
    else if (a === 'ntg') { const k = +b.dataset.i; S.nt.on[k] = !S.nt.on[k]; R(); emit(o, { type: 'set', id: 'urgent-' + k, value: S.nt.on[k] }); }
    else if (a === 'ntrm') { S.nt.custom.splice(+b.dataset.i, 1); R(); }
    else if (a === 'naway') { setAwayFromSettings(!S.nt.away); }
    else if (a === 'acc') { S.open['acc-' + id] = !S.open['acc-' + id]; R(); }
    else if (a === 'aiadd') { const k = b.dataset.v || ''; S.ai.add = !(S.ai.add && S.ai.pick === k); S.ai.pick = k; S.ai.prov = SAMPLE ? ({ claude: 'Anthropic', gpt: 'OpenAI' } as Dyn)[k] ?? null : null; S.ai.who = null; R(); }
    else if (a === 'aimore') { S.ai.more = !(S.ai.more ?? S.focus === 'policy'); R(); }
    else if (a === 'aitip') { S.ai.tip = !S.ai.tip; R(); }
    else if (a === 'aiaddx') { S.ai.add = false; S.ai.prov = null; S.ai.who = null; R(); }
    else if (a === 'aiprov') { S.ai.prov = b.dataset.v; S.ai.key = ''; S.ai.addr = ''; S.ai.who = null; R(); }
    else if (a === 'aiwho') { S.ai.who = b.dataset.v; R(); }
    else if (a === 'aishare') shareOrTakeBack(id, S.ai.accts[id].shared !== true).then((said) => ctx.data.get('settings.providers').then((v: Dyn) => {
      const ai = aiFromProviders(v ? cleanDeep(v) : null); if (ai) { S.ai.order = ai.order; S.ai.accts = ai.accts; } S.ai.note = said || null; R();
    })).catch(failed);
    else if (a === 'aireplace') { if (!S.ai.accts[id]) return; S.ai.rep = id; S.ai.nkey = ''; S.ai.naddr = ''; S.ai.needKey = false; S.ai.ren = null; S.ai.sign = null; R(); }
    else if (a === 'aireplacex') { S.ai.rep = null; S.ai.nkey = ''; S.ai.naddr = ''; S.ai.needKey = false; R(); }
    else if (a === 'aireplacego') {
      const x = S.ai.accts[id]; if (!x) return;
      const isAddr = x.repair === 'address', raw = String(isAddr ? S.ai.naddr : S.ai.nkey || '').trim();
      if (!raw) return;
      if (isAddr && !/^https?:\/\/\S+$/i.test(raw)) { S.ai.note = 'Enter an address that starts with http:// or https://.'; R(); return; }
      const again = isAddr ? String(S.ai.nkey || '').trim() : '';
      S.ai.rep = null; S.ai.nkey = ''; S.ai.naddr = '';
      const what = isAddr ? 'address' : 'key';
      const saved = (note: string): void => { ctx.data.get('settings.providers').then((pv: Dyn) => { refreshAi(pv); S.ai.note = note; R(); }).catch(() => { S.ai.note = note; R(); }); };
      if (x.spaceKey === true) {
        ctx.data.act('settings.replace-space-key', { providerKey: x.providerKey, key: raw, idempotencyKey: idem() }).then(
          () => saved(`Replaced the key of ${x.n}.`),
          (e: Dyn) => { S.ai.note = refused(`The key of ${x.n} was not replaced.`, e); R(); },
        );
      } else {
        const act = isAddr ? 'settings.replace-account-address' : 'settings.replace-account-key';
        const input = isAddr ? { providerId: id, itemId: x.itemId, address: raw, ...(again ? { key: again } : {}) } : { providerId: id, itemId: x.itemId, key: raw };
        ctx.data.act(act, input).then(
          () => {
            const unchecked = (): void => saved(`The ${what} of ${x.n} was saved, but it could not be checked.`);
            ctx.data.get('settings.test-account', { providerId: id }).then((v: Dyn) => {
              const t = v && typeof v === 'object' ? v as Dyn : null;
              if (t && t.ok === true) { saved(`Replaced the ${what} of ${x.n}.`); return; }
              if (t && t.ok === false && typeof t.detail === 'string' && !/^Couldn.t check/.test(t.detail)) {
                saved(isAddr ? `The address of ${x.n} did not answer.` : `The key of ${x.n} was refused.`); return;
              }
              unchecked();
            }).catch(unchecked);
          },
          (e: Dyn) => { S.ai.note = refused(`The ${what} of ${x.n} was not replaced.`, e); if (isAddr) { S.ai.rep = id; S.ai.naddr = raw; S.ai.needKey = true; } R(); },
        );
      }
    }
    else if (a === 'airename') { if (!S.ai.accts[id]) return; S.ai.ren = id; S.ai.renVal = S.ai.accts[id].n; S.ai.rep = null; S.ai.sign = null; R(); }
    else if (a === 'airenamex') { S.ai.ren = null; S.ai.renVal = ''; R(); }
    else if (a === 'airenamego') {
      const x = S.ai.accts[id], was = x ? x.n : '', next = String(S.ai.renVal || '').trim();
      if (!x || !next || next === was) { S.ai.ren = null; S.ai.renVal = ''; R(); return; }
      S.ai.ren = null; S.ai.renVal = '';
      const renAct = x.spaceKey === true ? 'settings.rename-space-key' : 'settings.rename-account';
      const renInput = x.spaceKey === true ? { name: next } : { providerId: id, itemId: x.itemId, name: next };
      ctx.data.act(renAct, renInput).then(() => ctx.data.get('settings.providers').then((pv: Dyn) => {
        refreshAi(pv); S.ai.note = `Renamed ${was} to ${next}.`; R();
      })).catch((e: Dyn) => { S.ai.note = refused(`${was} was not renamed.`, e); R(); });
    }
    else if (a === 'aiagain') {
      const x = S.ai.accts[id]; if (!x) return;
      beginSign(x.providerKey, id);
    }
    else if (a === 'aisignx') { S.ai.sign = null; R(); }
    else if (a === 'aisigncode') { const sh = S.ai.sign; if (!sh || !sh.flow) return; pollAgain(sh, true); }
    else if (a === 'aisign') { const prov = S.ai.prov; S.ai.key = ''; S.ai.add = false; S.ai.prov = null; R(); if (prov) beginSign(prov, ''); }
    else if (a === 'aiaddgo') {
      const p = AIPROV.find((x: Dyn) => x.n === S.ai.prov);
      const isLocal = p?.local === true, isCustom = p?.addr === true && !isLocal;
      if (!p || (p.addr && !S.ai.addr.trim()) || (!isLocal && !S.ai.key.trim()) || (!p.addr && whoUnsaid(S.ai.may, S.ai.who))) return;
      const act = isLocal ? 'settings.ai-local' : isCustom ? 'settings.ai-custom' : !p.addr && S.ai.may.ask && S.ai.who === 'everyone' ? 'settings.ai-key-everyone' : 'settings.ai-key';
      const prov = S.ai.prov, key = S.ai.key, addr = S.ai.addr; S.ai.key = ''; S.ai.addr = ''; S.ai.who = null;
      const customName = /^https?:\/\/([^/:?#]+)/i.exec(addr.trim())?.[1] ?? 'Compatible endpoint';
      const addInput = isLocal ? { address: addr, idempotencyKey: idem() } : isCustom ? { name: customName, address: addr, key, idempotencyKey: idem() } : { provider: prov, key, address: addr, idempotencyKey: idem() };
      // the key goes once to the door; the account row comes from what the product answers, and is made here only when nothing answers (the sample)
      ctx.data.act(act, addInput).then(() => ctx.data.get('settings.providers')).then((v: Dyn) => {
        const ai = aiFromProviders(v ? cleanDeep(v) : null);
        if (ai) { S.ai.order = ai.order; S.ai.accts = ai.accts; S.ai.add = false; S.ai.prov = null; S.ai.note = 'Added.'; } else if (SAMPLE) { S.ai.key = key; addAcct(prov); } else { S.ai.add = false; S.ai.prov = null; S.ai.note = 'Added.'; }
        R(); emit(o, { type: 'added', id: 'ai' });
      }).catch(failed);
    }
    else if (a === 'airm') { S.ai.conf = id; R(); }
    else if (a === 'aiconfx') { S.ai.conf = null; R(); }
    else if (a === 'airmgo') {
      const x = S.ai.accts[id], n = x.n; S.ai.conf = null; R();
      const act = x.spaceKey === true ? 'settings.remove-space-key' : 'settings.remove-account';
      const input = x.spaceKey === true ? {} : { providerId: id };
      ctx.data.act(act, input).then(() => { S.ai.order = S.ai.order.filter((y: Dyn) => y !== id); S.ai.note = `Removed ${n}.`; R(); emit(o, { type: 'removed', id }); }).catch((e) => { S.ai.note = refused(`${n} was not removed.`, e); R(); });
    }
    else if (a === 'allacc') { if (o.onOpen) o.onOpen({ kind: 'sys', id: 'ai' }); }
    else if (a === 'tg') { S.tg[b.dataset.k] = !S.tg[b.dataset.k]; R(); emit(o, { type: 'set', id: b.dataset.k, value: S.tg[b.dataset.k] }); }
    else if (a === 'inv') { S.inv = !S.inv; R(); }
    else if (a === 'sendinv') { S.inv = false; S.invN = (S.invN || 0) + 1; R(); emit(o, { type: 'invited' }); }
    else if (a === 'agent') { if (o.onOpen) o.onOpen({ kind: 'grow', id }); }
    else if (a === 'dial') { S.dial = id; R(); emit(o, { type: 'set', id: 'dial', value: id }); }
    else if (a === 'unallow') { S.allowed.splice(+b.dataset.i, 1); R(); }
    else if (a === 'yours') { if (o.onOpen) o.onOpen({ kind: 'yours' }); }
    else if (a === 'ledger') { if (o.onOpen) o.onOpen({ kind: 'ledger', id: 'all' }); }
    else if (a === 'copy') { const ck = b.dataset.k; (b.dataset.secret ? ctx.data.act('settings.copy-secret', { what: b.dataset.secret, id: b.dataset.sid || '' }) : (ctx.copy ? ctx.copy(b.dataset.txt) : ctx.data.act('settings.clipboard', { text: b.dataset.txt }))).then(() => { S.copied = ck; R(); later(() => { S.copied = ''; if (cur && cur.el === el) R(); }, 1600); }).catch((e: Dyn) => { failed(e); if (e && e.name === 'NotAvailableError') ctx.onAction({ type: 'notice', text: 'Copying does not work here. Select the words and copy them.' }); }); }
  });
  on('pointerdown', (e: Dyn) => {
    const g = e.target.closest && e.target.closest('[data-a=aigrip]'); if (!g || e.button) return;
    const rows = [...el.querySelectorAll('.sy-row[data-id]')], row = g.closest('.sy-row'), from = rows.indexOf(row);
    const rects = rows.map((r: Dyn) => r.getBoundingClientRect()), h = rects[from].height, y0 = e.clientY; let to = from;
    row.classList.add('drag'); g.setPointerCapture(e.pointerId); e.preventDefault();
    rows.forEach((r: Dyn) => { if (r !== row) r.style.transition = 'transform .16s ease'; });
    const mv = (ev: Dyn) => {
      const dy = ev.clientY - y0; row.style.transform = `translateY(${dy}px)`;
      const c = rects[from].top + h / 2 + dy; let t = from;
      rects.forEach((r: Dyn, i: Dyn) => { if (i !== from && ((i < from && c < r.top + r.height / 2) || (i > from && c > r.top + r.height / 2))) t = i < from ? Math.min(t, i) : Math.max(t, i); });
      to = t;
      rows.forEach((r: Dyn, i: Dyn) => { if (r === row) return; r.style.transform = (from < to && i > from && i <= to) ? `translateY(${-h}px)` : (from > to && i >= to && i < from) ? `translateY(${h}px)` : ''; });
    };
    const up = () => {
      g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      if (to !== from) moveAccount(from, to); else R();
    };
    g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
  on('input', (e: Dyn) => {
    const k = e.target.dataset && e.target.dataset.in; if (!k) return;
    const v = e.target.value;
    if (k === 'q') { S.q = v; S.say = false; const m = el.querySelector('.vg-fieldwrap'); const pos = e.target.selectionStart; R(); const i = el.querySelector('[data-in=q]'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
    else if (k === 'tmmail') people.input(k, v); else if (own.input(k, v)) return; else if (k === 'rlname') roles.input(k, v); else if (k === 'tgname') teams.input(k, v); else if (k.startsWith('nm-')) numbers.input(k, v); else if (k.startsWith('bk')) backups.input(k, v); else if (k.startsWith('kp')) keeping.input(k, v); else if (k.startsWith('wp')) erasing.input(k, v); else if (k.startsWith('gn')) general.input(k, v); else if (k === 'tcname') mine.input(k, v); else if (k.startsWith('nw')) network.input(k, v); else if (k.startsWith('nf')) notify.input(k, v); else if (k.startsWith('sp')) spend.input(k, v); else if (k === 'svname' || k === 'svcnick') computers.input(k, v); else if (k.startsWith('cn')) services.input(k, v); else if (k === 'aikey') S.ai.key = v; else if (k === 'aiaddr') S.ai.addr = v; else if (k === 'ainewkey') S.ai.nkey = v; else if (k === 'ainewaddr') S.ai.naddr = v; else if (k === 'ainame') S.ai.renVal = v; else if (k === 'signcode') { if (S.ai.sign) S.ai.sign.code = v; }
    else if (k === 'liccode') S.x.lic.code = v; else if (k === 'keyname') S.x.keyName = v; else if (k === 'teamname') S.x.teamName = v; else if (k === 'rentaddr') S.rent.addr = v; else if (k === 'bname') S.bucket.name = v; else if (k === 'netf') S.netf = v;
    else if (k === 'integq') { S.integQ = v; const h = el.querySelector('[data-hint]'); if (h) { const q = v.trim(); h.textContent = !q ? 'Vyre finds it, asks for what it needs, and tests it.' : /^sk-|^[a-z0-9_-]{24,}$/i.test(q) ? 'This looks like a key. Vyre will work out whose it is and what it is for.' : `Vyre will look for ${q} and connect it.`; } }
  });
  on('keydown', (e: Dyn) => {
    const gr = e.target.closest && e.target.closest('[data-a=aigrip]');
    if (gr && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); const ord = S.ai.order, i = ord.indexOf(gr.dataset.id), j = i + (e.key === 'ArrowUp' ? -1 : 1); if (j >= 0 && j < ord.length) { moveAccount(i, j); const ng = el.querySelector(`[data-a=aigrip][data-id=${gr.dataset.id}]`); ng && ng.focus(); } return; }
    if (e.key === 'Escape') { if (S.menu) { const m = S.menu; S.menu = null; R(); const w = el.querySelector(`[data-a=menu][data-m="${m}"]`); if (w) w.focus(); } else if (S.part) { setPart(null); } return; }
    if (e.key === 'Enter' && e.target.dataset) {
      const k = e.target.dataset.in;
      if (k === 'integq') { const b = el.querySelector('[data-a=integGo]'); b && b.click(); }
      if (k === 'tmmail') people.press('make', '', '');
      if (k === 'liccode') X('licgo', { dataset: {} }, O());
      if (k === 'q' && /back ?up|bucket|s3/i.test(S.q)) { S.say = true; R(); }
    }
  });
}
const plan = (text: Dyn) => {
  const r: Dyn = interpret(text); if (!r) return null;
  r.run = () => { if (r.set) r.set(); if (r.add && r.kind === 'part') S.addT = r.add; if (r.kind === 'card') S.say = true; else { S.say = false; S.part = r.part; } if (cur) { render(cur.el, cur.opts); if (S.part) reveal(cur.el); if (cur.opts.onAction && r.kind === 'part') cur.opts.onAction({ type: 'page', id: r.part }); } };
  r.review = () => { S.say = false; S.part = r.part; if (r.add) S.addT = r.add; S.storeDone = null; if (cur) { render(cur.el, cur.opts); reveal(cur.el); if (cur.opts.onAction) cur.opts.onAction({ type: 'page', id: r.part }); } };
  return r;
};
api = {
  update: () => { const was = lastKey.v; lastKey.v = (opts.start || []).join(','); el.classList.toggle("dark", opts.theme === "dark"); el.setAttribute("data-theme", opts.theme === "dark" ? "dark" : "light"); if (lastKey.v !== was) { applyStart(opts); } render(el, opts); },
  say: (text: Dyn) => { const r = plan(text); if (!r) return false; r.run(); return true; },
  hint: () => (S.nt && S.nt.hint ? 'Say what is urgent, like anything from Tidewater' : 'Ask or change Settings'),
  closePart: () => { if (!S.part) return; S.part = null; S.page = 'home'; S.menu = null; S.conf = null; render(el, opts); emit(opts, { type: 'page', id: 'home' }); },
  // the page the address names ("" for the list); it says nothing back, the address already has it
  part: (id: string) => {
    const known = Object.hasOwn(PAGE_NAME, id);
    const next = known ? id : id ? 'ai' : null;
    const row = !known && id && S.ai && S.ai.accts && Object.hasOwn(S.ai.accts, id) ? id : null;
    const pageSame = next === (S.part || null);
    const rowSame = !row || !!S.open['acc-' + row];
    /* the page or list a plain id names closes any account row that was open */
    const rows = !row && id ? Object.keys(S.open).filter((k) => k.startsWith('acc-') && S.open[k]) : [];
    for (const k of rows) S.open[k] = false;
    if (pageSame && rowSame && !rows.length) return;
    if (row) { S.open['acc-' + row] = true; S.ai.conf = null; S.ai.ren = null; S.ai.renVal = ''; S.ai.rep = null; S.ai.nkey = ''; S.ai.sign = null; }
    S.part = next; S.page = next || 'home'; S.menu = null; S.conf = null; render(el, opts); if (next) reveal(el);
  },
  setAway: (on: Dyn, since: Dyn) => { S.nt.away = !!on; S.nt.since = on ? (since || S.nt.since || hhmm()) : ''; render(el, opts); },
};
  };
  Promise.all([ask('settings.load'), ask('settings.providers'), ask('settings.people'), ask('settings.roles'), ask('settings.checkpoint'), ask('settings.projects'), ask('session.me'), ask('settings.tools'), ask('settings.license'), ask('session.space'), ask('settings.agents'), ask('settings.away'), ask('settings.chats'), mayShareKey(ctx.data, 'settings.may-share')]).then(([load, providers, people, roles, checkpoint, projects, me, tools, license, space, agents, away, chats, may]) => {
    if (!gone) run(applyOverlay(cleanDeep(load ?? emptySettings()), cleanDeep({ me, providers, people, roles, checkpoint, projects, tools, license, space, agents, away, chats })), may);
    if (!gone && api && ctx.id && ctx.id !== ctx.view) api.part(ctx.id); /* a system view is named by its id: that is not an account to open */
  });
  return { way: (id) => { if (!id && api) api.closePart(); }, update(c) { ctx = { ...ctx, ...c } as SurfaceCtx; sync(); if (api) { api.update(); if (typeof c.id === 'string' && c.id !== ctx.view) api.part(c.id); /* asked for Team again: the key is the same, so say the page */ if (c.view === 'team' || c.view === 'members') api.part('members'); } }, say: (t) => !!api && api.say(t), hint: () => (api ? api.hint() : 'Ask or change Settings'), unmount() { gone = true; endAdding(); ac.abort(); el.innerHTML = ''; el.classList.remove('v2', 'v2-settings'); } };
}
