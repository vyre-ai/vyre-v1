// The sample set of the phone: the prototype's story (next-phone/phone.js, Friday 12 December 14:20). Reads no clock.
import type { SampleSet } from '../provider/types.ts';
import { sample as runSample } from '../run/sample.ts';
import { ASKS, CATCHUP, OTHER_URGENT } from './asks.ts';
import type { Running } from '../room/queries.ts';
import type { FindResult, Found } from './types.ts';
import { buildSettings } from './settings-data.ts';
import mailData from './mail.json' with { type: 'json' };
import knowsData from './knows.json' with { type: 'json' };
import threads from './threads.json' with { type: 'json' };
import planData from './plan.json' with { type: 'json' };
import type { Away, CatchUp as CatchUpT, Spent, Board3, BoardItem, Piece, ProjectState, Door, Usage, Huddle, KnowItem, Knows, Mail, MailAnswered, MailNeed, AskFull, CatchUp, Card, Home, Lock, Msg, Thread, ThreadRow, Threads, Urgent } from './types.ts';

const CARDS: Card[] = [
  { id: 'calls', n: 'Book 10 demo calls', num: '3', of: 'of 10', st: 'On pace', series: [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 3], now: 'Sage is checking 94 new emails. Otto reads version 3 next.', ask: { id: 'g-v3', q: 'Send version 3 to 120 dental clinics?', urgent: 'window closes 17:00' }, spend: '$212 of $600' },
  { id: 'inv', n: 'December invoices', num: '12', of: 'ready', st: 'Due Friday', series: [0, 0, 2, 4, 5, 7, 8, 9, 10, 11, 12, 12], now: 'Nothing is running. Mira sends on Friday 09:00 once you say so.', ask: { id: 'inv', q: 'Send the 12 December invoices on Friday?' }, spend: '$3' },
  { id: 'ads', n: 'Cost per lead under $40 on Meta', num: '$52', of: 'was $71', st: 'Improving', series: [71, 70, 68, 66, 63, 61, 58, 57, 55, 54, 53, 52], now: 'Otto is writing 6 new creatives from the two winners.', spend: '$41' },
  { id: 'web', n: 'New site live on 6 January', num: '4', of: 'of 9 tasks', st: 'On pace', series: [0, 0, 1, 1, 1, 2, 2, 3, 3, 3, 4, 4], now: 'Mira is testing the contact form. Otto is timing the home page.', spend: '$64' },
  { id: 'ab', n: '15% more trial starts from pricing', num: '+9%', of: 'day 5 of 14', st: 'Too early to call', series: [0, 1, 3, 4, 6, 5, 7, 8, 9], now: 'Counting trial starts every hour. Nothing else is running.', spend: '$9' },
  { id: 'support', n: 'Customer replies in under 2 hours', num: '1 h 40', of: 'this week', st: 'Holding', series: [5, 4.6, 4.1, 3.5, 3, 2.6, 2.4, 2.2, 2, 1.9, 1.8, 1.67], now: 'Sage is answering replies. One has waited 20 minutes.', spend: '$27' },
  { id: 'partner', n: 'Partnership with Tidewater Group', num: '', of: '', st: 'Waiting on them', steps: ['Intro call', 'Proposal sent', 'Their review', 'Terms agreed', 'Signed'], stepAt: 2, now: 'Waiting on Tidewater. Otto follows up on Friday morning.', spend: '$12' },
  { id: 'brand', n: 'Brand refresh', num: 'Exploring', of: '3 directions', st: 'Moving', word: true, now: 'Mira is drawing the board for direction C.', spend: '$18' },
];

const home: Home = { space: 'Northwind', needs: 4, messages: 7, cards: CARDS, placeholder: 'Ask or start anything' };

const T = threads as unknown as { list: Record<string, ThreadRow[]>; chat: Record<string, Msg[]> };
const ASK: Record<string, { id: string; q: string; urgent?: string }> = {
  'g-v3': { id: 'g-v3', q: 'Send version 3 to 120 dental clinics?', urgent: 'window closes 17:00' },
  'g-price': { id: 'g-price', q: 'Dana Kim at Tidewater Clinic asked the price for 40 seats. Send this answer?' },
  inv: { id: 'inv', q: 'Send the 12 December invoices on Friday?' },
};
const goneIds = new Set<string>();
// one reply saved something to memory, and a chat other people share says it in a line of its own
const toldIn = T.chat['calls:followup']?.findLast((m) => m.k === 'm' && m.by === 'mira');
if (toldIn?.k === 'm') Object.assign(toldIn, { id: 'followup-told', saved: { from: 0, to: 2 } });
T.chat['calls:bounce']?.push({ k: 'note', id: 'bounce-noted', t: 'Bounced addresses are checked on Mondays.', noted: { id: 'fact_shared', text: 'Bounced addresses are checked on Mondays.', at: 1 } });
const underRule: Extract<Msg, { k: 'note' }> = { k: 'note', id: 'bounce-ran', t: 'sent a message to dana@tidewater.example', ran: { rule: 'rule_demo', by: 'mira', state: 'on' } };
T.chat['calls:bounce']?.push(underRule);
const nameOf = (pid: string): string => CARDS.find((c) => c.id === pid)?.n ?? pid;

const M = mailData as unknown as { NEEDS: MailNeed[]; TNEEDS: MailNeed[]; ANS: MailAnswered[]; TANS: MailAnswered[] };
const mailState: Record<string, 'sent' | 'left' | undefined> = {};
const buildMail = (channel: 'mail' | 'texts'): Mail => {
  const texts = channel === 'texts';
  const needs = (texts ? M.TNEEDS : M.NEEDS).map((n): MailNeed => ({ ...n, ...(n.stuck ? { stuck: { bad: 'dana.kim@tidewaterclinic.example', found: 'dana@tidewater-clinic.example' } } : {}), ...(mailState[n.id] ? { status: mailState[n.id]! } : {}) }));
  return { channel, arrived: texts ? 14 : 38, answered: texts ? 9 : 21, filed: texts ? 3 : 13, needs, answers: texts ? M.TANS : M.ANS, lead: 'Mira', account: texts ? 'Every number' : 'jordan@northwind.example' };
};
const FIND_KINDS = ['Project', 'File', 'Table', 'App', 'Keys and logins', 'Automation'];
const FIND_PLURAL: Record<string, string> = { Project: 'Projects', File: 'Files', Table: 'Tables', App: 'Apps', Automation: 'Automations' };
const things = (): Found[] => [
  ...CARDS.map((c): Found => ({ t: c.n, r: 'Project', open: { kind: 'project', id: c.id } })),
  ...['Email version 1', 'Email version 2', 'Email version 3', 'Handbook draft 3', 'Tidewater proposal', 'pricing.md'].map((t, i): Found => ({ t, r: 'File', open: { kind: 'file', id: String(i) } })),
  ...['Leads', 'Customers', 'Plans'].map((t): Found => ({ t, r: 'Table', open: { kind: 'table', id: t } })),
  ...['Outreach', 'Price watch', 'Customer replies', 'Invoice run'].map((t): Found => ({ t, r: 'App', open: { kind: 'app', id: t.toLowerCase().replace(/ /g, '-') } })),
  { t: 'The Vault', r: 'Keys and logins', open: { kind: 'vault' } },
  ...['Reply watcher', 'Daily report', 'Spend check', 'Trial counter', 'Inbox check'].map((t): Found => ({ t, r: 'Automation', open: { kind: 'running' } })),
];
const KN = knowsData as unknown as KnowItem[];
const kst: Record<string, { st?: string; reach?: string; done?: boolean; ver?: KnowItem['ver']; tools: Record<number, boolean>; note?: string }> = {};
const ks = (id: string): NonNullable<(typeof kst)[string]> => (kst[id] ??= { tools: {} });
const buildKnows = (): Knows => ({
  reachWords: { me: 'only you', people: 'you and Priya', project: 'Demo calls only', everyone: 'everyone at Northwind' },
  items: KN.map((x): KnowItem => {
    const k = ks(x.id);
    const out: KnowItem = { ...x, st: k.st ?? x.st, reach: k.reach ?? x.reach, ver: k.ver ?? x.ver };
    if (k.done) delete out.review;
    if (k.done) out.outside = false;
    if (x.tools) out.offs = x.tools.map((_t, i) => i).filter((i) => (k.tools[i] !== undefined ? !k.tools[i] : (x.offs ?? []).includes(i) || !!x.outside));
    return out;
  }),
});
const HLINES: Huddle['lines'] = [
  ['mira', 'Version 2 is tired. I would send version 3 to the dental clinics only.', null],
  ['sage', 'Dental clinics reply at 9%. Gyms reply at 2%.', null],
  ['jordan', 'Drop the gyms. And keep the date, 31 January.', 'Gyms are dropped.'],
  ['mira', 'Ten is still within reach. The goal stays at 10 calls and the date stays.', 'Goal stays at 10 calls, 31 January.'],
  ['jordan', 'Otto, take the price questions so I do not have to.', null],
  ['otto', 'Understood. I will answer them up to 20 seats.', 'Otto answers price questions up to 20 seats.'],
];
const AGENDA = ['Send version 3 to the dental clinics only', 'Who takes the price questions', 'Keep the date, 31 January'];
const hud = { said: 0, muted: false, ended: false, undone: {} as Record<string, boolean> };
const buildHuddle = (id: string): Huddle => ({
  project: { id, n: nameOf(id) },
  people: ['jordan', 'mira', 'sage', 'otto'],
  lines: HLINES,
  said: hud.said,
  muted: hud.muted,
  ended: hud.ended,
  changes: HLINES.slice(0, hud.said).flatMap((l) => (l[2] ? [{ text: l[2], undone: !!hud.undone[l[2]] }] : [])),
  agenda: AGENDA,
});
const UROWS: Usage['rows'] = [
  { id: 'calls', n: 'Book 10 demo calls', att: 14, deep: 95, per: '13 min per booked call' },
  { id: 'ads', n: 'Cost per lead under $40 on Meta', att: 9, deep: 40, per: '21 min for $19 off every lead' },
  { id: 'web', n: 'New site live on 6 January', att: 31, deep: 70, per: '8 min per finished task' },
  { id: 'ab', n: '15% more trial starts from pricing', att: 3, deep: 10, per: '3 min for the whole test' },
  { id: 'support', n: 'Customer replies in under 2 hours', att: 6, deep: 0, per: '10 seconds per reply' },
  { id: 'inv', n: 'December invoices', att: 4, deep: 0, per: '20 seconds per invoice' },
  { id: 'partner', n: 'Partnership with Tidewater Group', att: 5, deep: 20, per: '5 min for the whole proposal' },
  { id: 'brand', n: 'Brand refresh', att: 2, deep: 45, per: 'nothing asked of you' },
];
const GIVE = [
  { id: 'follow', t: 'Let Mira send follow-up emails without asking', why: 'You approved them 6 times this week. None was changed.', save: 4, done: 'Mira sends follow-ups without asking, up to 40 a day.' },
  { id: 'report', t: 'One report at 17:00 for all six projects', why: 'You opened five separate reports a day.', save: 9, done: 'One report at 17:00 from tomorrow.' },
  { id: 'rule', t: 'Give Otto the brand guide as a rule', why: 'You fixed the same wording in his notes 3 times.', save: 6, done: 'Otto checks wording against the brand guide first.' },
];
const given: Record<string, boolean> = {};
const DOORS: Record<string, [string, string]> = {
  out: ['You are signed out.', 'Nothing stopped. 21 automations are still running, and 4 things wait for you.'],
  mail: ['Check your email.', 'We sent a link to jordan@northwind.example. It works once, for 15 minutes.'],
  expired: ['That link has expired.', 'A link works once, for 15 minutes. Nothing is wrong with your account, and nothing in Northwind stopped.'],
  used: ['That invite was already used.', 'Sign in, or ask Priya for a new one.'],
  asleep: ['Northwind is not answering.', 'Its home is a computer that may be asleep. Personal still opens, because it lives on this phone.'],
  invite: ['Priya invited you to Northwind.', 'You will see Demo calls and New site, from today. Mira leads, and Priya\u2019s Claude Work pays.'],
};
const DBTN: Record<string, Door['buttons']> = {
  out: [{ t: 'Sign in with Face ID', act: 'signin', main: true }, { t: 'Continue with Google', act: 'signin' }, { t: 'Email me a link', to: 'mail' }],
  mail: [{ t: 'Open the link', act: 'signin', main: true }, { t: 'Send a new link', act: 'newlink' }],
  expired: [{ t: 'Send a new link', to: 'mail', main: true }, { t: 'Sign in another way', to: 'out' }],
  used: [{ t: 'Sign in', to: 'out', main: true }, { t: 'Ask Priya for a new invite', act: 'newinvite' }],
  asleep: [{ t: 'Try again', to: 'out', main: true }, { t: 'Tell me by email', act: 'tellme' }, { t: 'Open Personal', act: 'personal' }],
  invite: [{ t: 'Join Northwind', act: 'signin', main: true }, { t: 'Sign in first', to: 'out' }],
};
const DLINK: Record<string, Door['link']> = { out: { t: 'Open an invite', to: 'invite' }, mail: { t: 'Open yesterday\u2019s link', to: 'expired' }, invite: { t: 'Open the used invite', to: 'used' } };
const PD = planData as unknown as { PIECES: Piece[]; BOARD: Board3 };
const pown: Record<string, 'me' | 'lead'> = {};
const added: BoardItem[] = [];
const board3 = (): Board3 => {
  const board: Board3 = { questions: [...PD.BOARD.questions], decisions: [...PD.BOARD.decisions], facts: [...PD.BOARD.facts] };
  for (const a of added) (board as Record<string, BoardItem[]>)[a[7] ?? 'decisions']!.unshift(a);
  return board;
};
const piecesOf = (id: string): Piece[] => {
  const c = CARDS.find((x) => x.id === id);
  const base: Piece[] = id === 'calls' ? PD.PIECES : [{ id: id + '0', t: c?.now ?? '', agent: 'mira', by: 'mira', state: 'running', status: 'Running', stand: (c?.now ?? '').toLowerCase().replace(/\.$/, ''), points: [] }];
  return base.map((p): Piece => (pown[p.id] === 'me' ? { ...p, owner: 'jordan' } : pown[p.id] === 'lead' ? (({ owner, ...r }) => (void owner, r))(p) : p));
};
const buildProject = (id: string): ProjectState => {
  const c = CARDS.find((x) => x.id === id);
  const calls = id === 'calls';
  const overview: ProjectState['overview'] = calls
    ? [['Progress', ['3 of 10 calls booked, read from the calendar. About 22 January at this pace.', '7.9% of emails replied (19 of 240), read from Instantly. The line is 5%.']], ['Running', ['Sage: Checking 94 new emails. Step 6 of 10.', 'Otto: Reading version 3 of the email. Step 2 of 5.']], ['Waiting', ['Follow-ups are waiting for this Mac, 59 to go.', 'Replies are scheduled for Monday 09:00, or sooner if Dana answers.', 'Rook is scheduled for 02:00, then checks the inboxes.']], ['Needs you', ['You: 3 decisions. Version 3 has held Mira for 40 min.']]]
    : [['Progress', [`${c?.num ?? ''} ${c?.of ?? ''}. ${c?.st ?? ''}`.trim()]], ['Running', [c?.now ?? '']], ['Waiting', ['Nothing is waiting.']], ['Needs you', [c?.ask ? '1 decision.' : 'Nothing needs you.']]];
  return { id, n: c?.n ?? id, lead: 'mira', me: 'jordan', team: ['jordan', 'mira', 'sage', 'otto', 'rook'].slice(0, calls ? 5 : 3), overview, ...(c?.spend ? { spent: c.spend } : {}), ...(calls ? { automated: '38% automated. 38% of this project\u2019s work is now automated, up from 31% last week.' } : {}) };
};
let catchRead = false;
let running: Running[] = [];
let awayOn = false;
const setv: Record<string, string> = {};
let space = 'northwind';
const resolved = new Set<string>();
const undone = new Set<string>();
const settled: string[] = [];
/** Asks set aside on this screen, the last one first. */
const asideIds: string[] = [];
const waiting = (): AskFull[] => ASKS.filter((a) => !resolved.has(a.id) && !asideIds.includes(a.id)).map((a) => ({ kind: 'approve', ...a }));
const WHERE: Record<string, string> = { 'g-v3': 'Demo calls, Version 3 copy', 'x-key': 'December invoices', 'x-priya': 'Pricing test' };
/** Urgent first: a send window closing, a key expiring today, a person mentioning you. */
function urgentList(): Urgent[] {
  const out: Urgent[] = [];
  const v3 = waiting().find((a) => a.id === 'g-v3');
  if (v3) out.push({ id: 'g-v3', t: 'Send version 3', why: typeof v3.urgent === 'string' ? v3.urgent : '', where: WHERE['g-v3'] ?? '', decide: true });
  for (const u of OTHER_URGENT) if (!resolved.has(u.id)) out.push(u);
  return out;
}
function catchup(): CatchUp {
  const needs = [...urgentList().map((u) => ({ id: u.id, t: u.t, urgent: true, l: `${u.where}. ${u.why.charAt(0).toUpperCase()}${u.why.slice(1)}` })), ...waiting().filter((a) => a.id !== 'g-v3').map((a) => ({ id: a.id, t: a.q, urgent: false, l: `${a.jobN}` }))];
  return { needs: needs.slice(0, 3), more: Math.max(0, needs.length - 3), done: CATCHUP.done.map((d) => ({ ...d, undone: undone.has(d.id) })), changed: CATCHUP.changed };
}

export const sample: SampleSet = {
  // the desktop's board answers the phone's Running too: one shape, one set of words
  'run.board': runSample['run.board'],
  'phone.brief': () => '# A chat, from Vyre\n\n## The job\n> The sample has no real chat to copy.',
  'phone.threads': (input) => {
    const pid = String((input as { id: string }).id);
    const list = (T.list[pid] ?? []).map((r): ThreadRow => { const u = ASK[r.asks[0] ?? '']?.urgent; return u ? { ...r, urgent: u } : r; });
    const needs = list.filter((t) => t.st === 'needsYou');
    const out: Threads = { project: { id: pid, n: nameOf(pid) }, threads: list };
    if (needs.length === 1) out.straightTo = needs[0]!.id;
    return out;
  },
  'phone.agentThreads': (input) => ({ project: { id: 'c', n: '' }, agent: String((input as { agentId: string }).agentId), threads: [] }),
  'phone.thread': (input) => {
    const key = String((input as { id: string }).id);
    const [pid = '', tid = ''] = key.split(':');
    const row = (T.list[pid] ?? []).find((t) => t.id === tid);
    if (!row) throw new Error('no such thread ' + key);
    const a = row.st === 'needsYou' ? ASK[row.asks[0] ?? ''] : undefined;
    const out: Thread = { project: { id: pid, n: nameOf(pid) }, thread: row, messages: T.chat[key] ?? [{ k: 'day', t: 'Today' }], ...(a ? { ask: a } : {}) };
    return out;
  },
  // what the chat's own menu asks about the chat on screen
  'room.kept': () => [{ id: 'fact_demo', text: 'Follow-ups are two lines and a question.', at: 1, thread: 'followup' }],
  'chatmenu.chat': (input) => {
    const id = String((input as { threadId: string }).threadId);
    return { threadId: id, title: Object.values(T.list).flat().find((t) => t.id === id)?.n ?? '', members: [] };
  },
  'phone.retry': () => ({ ok: true }),
  'phone.goal': () => ({}),
  'phone.goalCount': () => null,
  'phone.goalStates': () => null,
  'phone.goalStart': () => ({ ok: true }),
  'phone.goalExtend': () => undefined,
  'phone.goalClose': () => undefined,
  'phone.pause': () => null,
  'phone.agentChat': () => ({ threadId: 'v3' }),
  'phone.newThread': (input) => ({ id: 'new-' + String((input as { project: string }).project) }),
  'phone.home': (input) => {
    // a card that needs the person comes first
    const cards = home.cards.map((c) => ({ ...c, projectId: c.projectId ?? c.id })).filter((c) => !goneIds.has(c.projectId)).sort((a, b) => Number(!!b.ask) - Number(!!a.ask));
    void input;
    return { ...home, needs: waiting().length, cards };
  },
  'phone.gone': () => [...goneIds].map((id) => ({ id, title: nameOf(id) })),
  'chatmenu.archiveProject': (input, h) => {
    goneIds.add((input as { projectId: string }).projectId);
    h.invalidate();
    return { ok: true };
  },
  'chatmenu.unarchiveProject': (input, h) => {
    goneIds.delete((input as { projectId: string }).projectId);
    h.invalidate();
    return { ok: true };
  },
  // the sample Home counts mail, which its own card holds
  'phone.unread': () => null,
  'phone.away': (input): Away => ((awayOn || !!(input as { away?: boolean } | undefined)?.away) ? { away: true, since: '14:20' } : { away: false }),
  'phone.catchup': (): CatchUpT | null => (catchRead ? null : catchup()),
  'phone.clearAway': (_i, h) => {
    awayOn = false;
    h.invalidate();
    return { ok: true };
  },
  'phone.knows': () => buildKnows(),
  'phone.knowReview': (input, h) => {
    const i = input as { id: string; c: string };
    const k = ks(i.id);
    k.done = true;
    if (i.c === 'accept' || i.c === 'save') k.st = 'Active';
    if (i.c === 'dismiss' || i.c === 'deny') k.st = 'Archived';
    h.invalidate();
    return { ok: true };
  },
  'phone.knowTool': (input, h) => {
    const i = input as { id: string; i: number; on: boolean };
    ks(i.id).tools[i.i] = i.on;
    h.invalidate();
    return { ok: true };
  },
  'phone.knowShare': (input, h) => {
    const i = input as { id: string; r: string };
    ks(i.id).reach = i.r;
    h.invalidate();
    return { ok: true };
  },
  'phone.knowRestore': (input, h) => {
    const i = input as { id: string; i: number };
    const x = KN.find((q) => q.id === i.id);
    if (x) ks(i.id).ver = x.ver.slice(i.i);
    h.invalidate();
    return { ok: true };
  },
  'phone.huddle': (input) => buildHuddle(String((input as { id: string }).id)),
  'phone.ring': (input) => ({ project: { id: String((input as { id: string }).id), n: nameOf(String((input as { id: string }).id)) }, people: ['mira', 'sage', 'otto', 'rook'], agenda: AGENDA, line: 'Huddle, 3 items, about 12 minutes.' }),
  'phone.huddleStep': (_i, h) => {
    if (hud.said < HLINES.length && !hud.ended) hud.said++;
    h.invalidate();
    return { ok: true };
  },
  'phone.huddleMute': (input, h) => {
    hud.muted = !!(input as { muted: boolean }).muted;
    h.invalidate();
    return { ok: true };
  },
  'phone.huddleLeave': (_i, h) => {
    hud.ended = true;
    h.invalidate();
    return { ok: true };
  },
  'phone.huddleUndo': (input, h) => {
    const t = (input as { text: string }).text;
    hud.undone[t] = !hud.undone[t];
    h.invalidate();
    return { ok: true };
  },
  'phone.spent': (input): Spent => {
    const id = String((input as { id: string }).id);
    const rows = T.list[id] ?? [];
    const tools = new Map<string, number>();
    for (const r of rows) for (const [t, d] of (r as unknown as { tools: Array<[string, number]> }).tools ?? []) tools.set(t, (tools.get(t) ?? 0) + d);
    const total = rows.reduce((x, r) => x + ((r as unknown as { spend: number }).spend ?? 0), 0);
    const usd = (n: number): string => '$' + n;
    return { project: { id, n: nameOf(id) }, total: total > 0 ? usd(total) : '', byTool: [...tools].filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]).map(([t, d]) => [t, usd(d)]), byThread: rows.filter((r) => ((r as unknown as { spend: number }).spend ?? 0) > 0).map((r): [string, string] => [r.n, usd((r as unknown as { spend: number }).spend)]) };
  },
  'phone.project': (input) => buildProject(String((input as { id: string }).id)),
  'phone.plan': (input) => piecesOf(String((input as { id: string }).id)),
  'phone.board': (input) => (String((input as { id: string }).id) === 'calls' ? board3() : { questions: [], decisions: [], facts: [] }),
  'phone.assign': (input, h) => {
    const i = input as { id: string; piece: string; to: string };
    pown[i.piece] = i.to === 'jordan' ? 'me' : 'lead';
    h.invalidate();
    return { ok: true };
  },
  'phone.boardAdd': (input, h) => {
    const i = input as { id: string; kind: string; text: string };
    added.push([`a${added.length}`, 'jordan', 'Today', i.text, 'ledger', '', 'Added from the phone.', i.kind + 's'] as unknown as BoardItem);
    h.invalidate();
    return { ok: true };
  },
  'phone.usage': (): Usage => {
    const saved = GIVE.filter((g) => given[g.id]).reduce((x, g) => x + g.save, 0);
    void saved;
    return {
      supervision: UROWS.reduce((x, r) => x + r.att, 0),
      deep: UROWS.reduce((x, r) => x + r.deep, 0),
      spent: '$386',
      spentFor: 'this week',
      spentBy: [['Book 10 demo calls', '$212'], ['New site live on 6 January', '$64'], ['Cost per lead under $40 on Meta', '$41']],
      line: 'Your agents worked 412 hours this week. One minute of supervision moved about 6 hours of work.',
      rows: UROWS,
      give: GIVE.map((g) => ({ ...g, on: !!given[g.id] })),
    };
  },
  'phone.give': (input, h) => {
    const id = (input as { id: string }).id;
    given[id] = !given[id];
    h.invalidate();
    return { ok: true };
  },
  'phone.door': (input): Door => {
    const id = String((input as { id?: string }).id ?? 'out');
    const t = DOORS[id] ?? DOORS['out']!;
    const link = DLINK[id];
    return { id, title: t[0], text: t[1], buttons: DBTN[id] ?? DBTN['out']!, ...(link ? { link } : {}) };
  },
  'phone.doorAct': { ok: true },
  'phone.find': (input) => {
    const q = String((input as { q?: string }).q ?? '').trim().toLowerCase();
    const hit = (t: string): boolean => !q || t.toLowerCase().split(/[\s.\-]+/).some((w) => w.startsWith(q));
    const all = things().filter((o) => hit(o.t));
    const out: FindResult = { q, groups: FIND_KINDS.map((k) => ({ kind: FIND_PLURAL[k] ?? k, items: all.filter((o) => o.r === k).slice(0, q ? 8 : 3) })).filter((g) => g.items.length) };
    return out;
  },
  'phone.chats': () => {
    const DAY = 86_400_000, now = Date.UTC(2026, 11, 17, 9);
    return [
      { id: 'ch_launch', title: 'Launch plan', at: now, agents: ['mira'], people: [], before: { title: 'Repairing the printer', messageId: 'msg_printer', at: now - DAY } },
      { id: 'ch_sam', title: 'New chat', at: now - DAY, agents: [], people: ['per_s'] },
      { id: 'ch_price', title: 'Price list', at: now - 2 * DAY, agents: ['otto'], people: [] },
    ];
  },
  'phone.people': { per_s: 'Sam Ortiz' },
  'phone.old_chats': [],
  'phone.old_full': () => ({ messages: [] }),
  'phone.mail': () => buildMail('mail'),
  'phone.mailMine': () => ({ mailboxId: 'mbx_sample' }),
  'phone.texts': () => buildMail('texts'),
  'phone.textSend': (input, h) => {
    mailState[(input as { id: string }).id] = 'sent';
    h.invalidate();
    return { ok: true };
  },
  'phone.mailUnleave': (input, h) => {
    delete mailState[(input as { id: string }).id];
    h.invalidate();
    return { ok: true };
  },
  'phone.mailSend': (input, h) => {
    mailState[(input as { id: string }).id] = 'sent';
    h.invalidate();
    return { ok: true };
  },
  'phone.mailUnsend': (input, h) => {
    delete mailState[(input as { id: string }).id];
    h.invalidate();
    return { ok: true };
  },
  'phone.mailLeave': (input, h) => {
    mailState[(input as { id: string }).id] = 'left';
    h.invalidate();
    return { ok: true };
  },
  'phone.settings': () => buildSettings(setv),
  'phone.setSetting': (input, h) => {
    const i = input as { id: string; value: string };
    setv[i.id] = i.value;
    h.invalidate();
    return { ok: true };
  },
  'phone.settingsAct': (input, h) => {
    if ((input as { id: string }).id === 'renew') setv['renewed'] = 'yes';
    h.invalidate();
    return { ok: true };
  },
  'phone.account': () => ({ name: 'Jordan Lee', email: 'jordan@northwind.example', spaces: [{ id: 'northwind', n: 'Northwind', current: space === 'northwind' }, { id: 'personal', n: 'Personal', current: space === 'personal' }], away: awayOn }),
  'phone.setAway': (input, h) => {
    awayOn = !!(input as { away: boolean }).away;
    if (awayOn) catchRead = false;
    h.invalidate();
    return { ok: true };
  },
  'phone.switchSpace': (input, h) => {
    space = String((input as { id: string }).id);
    h.invalidate();
    return { ok: true };
  },
  // the sample company's own name, as the host would give it
  'session.space': { name: 'Northwind' },
  // words typed on Home start a chat with the Assistant
  'phone.accounts': { count: 1 },
  'phone.skills': [{ name: '/handover', hint: 'Write down where a job stands so someone else can take it', insert: '/handover ', group: 'Skills' }, { name: '/letters', hint: 'Short letters in our own voice', insert: '/letters ', group: 'Skills' }, { name: '/weekly-review', hint: 'What moved this week, what is stuck, what is next', insert: '/weekly-review ', group: 'Skills' }],
  'phone.answering': 'mira',
  'phone.assistant': { agentId: 'mira' },
  'phone.homeQuestion': null,
  'phone.chatStart': () => ({ threadId: 'v3' }),
  'phone.chatMain': () => ({ threadId: 'v3' }),
  'phone.license': () => null,
  'shell.look': () => ({ available: true, on: true, ideas: [
    { ideaId: "idea_1", text: "Your Lisbon trip starts on 9 January. The airport metro line is closed that week for works.", why: "A task due 9 January says: fly to Lisbon.", url: "https://example.org/metro-works" },
    { ideaId: "idea_2", text: "The quarterly tax filing is due on 15 January and no task for it exists yet.", why: "Your calendar has 'Tax filing due' on 15 January." },
    { ideaId: "idea_3", text: "Sam's contract review and the board call are on the same afternoon.", why: "Two events on 6 January overlap.", mark: "useful" },
  ] }),
  'shell.look.set': () => null, 'shell.look.mark': () => null, 'shell.look.missed': () => null, 'shell.look.run': () => null,
  'phone.hello': () => null,
  'phone.made': () => ({ count: 0, made: [] }),
  'phone.asks': () => ({ asks: waiting(), total: ASKS.length - asideIds.length }),
  'phone.aside': () => asideIds.map((id) => ({ id, title: ASKS.find((a) => a.id === id)?.q ?? '' })),
  'phone.askAside': (input) => void asideIds.unshift((input as { ask: string }).ask),
  'phone.askBack': (input) => void asideIds.splice(asideIds.indexOf((input as { ask: string }).ask), 1),
  'phone.waiting': () => ({ listening: true, asks: [] }),
  'phone.reminders': () => ({ items: [] }),
  'phone.lock': (input) => {
    const away = awayOn || !!(input as { away?: boolean } | undefined)?.away;
    const w = waiting();
    const v3 = w.find((a) => a.id === 'g-v3');
    const urgent: Urgent[] = away ? urgentList() : [];
    const lock: Lock = { date: 'Friday 12 December', time: away ? '16:40' : '13:45', away, urgent, settled: [...settled], ...(away ? { since: '14:20' } : { live: 'Meta ads: 6 new creatives, 2 winning. Live' }), ...(!away && v3 ? { ask: { id: v3.id, q: v3.q, ...(v3.urgent ? { urgent: v3.urgent } : {}) } } : {}) };
    return lock;
  },
  'phone.approve': (input, h) => {
    const i = input as { id: string };
    resolved.add(i.id);
    const a = ASKS.find((x) => x.id === i.id);
    if (a) settled.push('Allowed: ' + a.q);
    h.invalidate();
    return { ok: true, done: a?.done ?? 'Done.' };
  },
  'phone.decide': (input, h) => {
    const i = input as { id: string };
    resolved.add(i.id);
    h.invalidate();
    return { ok: true, done: ASKS.find((x) => x.id === i.id)?.done ?? 'Done.' };
  },
  'phone.rejectWork': (input, h) => {
    resolved.add((input as { id: string }).id);
    h.invalidate();
    return { ok: true };
  },
  'phone.reject': (input, h) => {
    const i = input as { id: string };
    resolved.add(i.id);
    settled.push('Denied: ' + (ASKS.find((x) => x.id === i.id)?.q ?? OTHER_URGENT.find((x) => x.id === i.id)?.t ?? i.id));
    h.invalidate();
    return { ok: true };
  },
  'phone.reply': (input, h) => {
    resolved.add((input as { id: string }).id);
    h.invalidate();
    return { ok: true };
  },
  'phone.catchRead': (_i, h) => {
    catchRead = true;
    h.invalidate();
    return { ok: true };
  },
  'phone.undoDone': (input, h) => {
    undone.add((input as { id: string }).id);
    h.invalidate();
    return { ok: true };
  },
  'phone.say': { ok: true },
  'phone.homeSay': { sent: true, reason: '', agentId: 'mira', name: 'Mira', threadId: 'v3' },
  // one chat has a reply already being written when it is opened
  'room.live': (input) => (String((input as { thread: string }).thread) === 'followup' ? [{ by: 'mira', text: 'Reading the replies' }] : []),
  'room.stop': { ok: true },
  'room.unkeep': { ok: true },
  'room.ask-again': () => {
    underRule.ran = { rule: 'rule_demo', by: 'mira', state: 'off' };
    return { ok: true };
  },
  'room.running': () => running,
  'room.background': (input, h) => {
    running = [...running, { id: 'run_' + (running.length + 1), by: String((input as { agent?: string }).agent ?? 'mira'), began: h.now() - 95_000, mayStop: true }];
    return { how: 'moved', moved: 1 };
  },
  'room.running.stop': (input) => {
    running = running.filter((r) => r.id !== (input as { run: string }).run);
    return { ok: true };
  },
};
