// The live map of the phone. The phone is a layout over the same data as the desktop, so each name takes the desktop's map for the same data (its capability and its input) and only
// reshapes the answer. Running is the run surface's own map. A name with no map answers nothing on a live Space and is listed in GAPS.md; nothing here invents data.
import { connectMaps } from '../learn/connect-live.ts';
import { answerGiven } from '../room/answers.ts';
import { folderNotesMap } from '../room/folder-notes.ts';
import { SHUT_VIEW } from '../provider/shut.ts';
import { nameAbove } from '../fresh.ts';
import { homeSayMap } from '../home-say.ts';
import { homeQuestionMap } from '../home-question.ts';
import { chatMenuMaps } from '../chatmenu/live.ts';
import { answering } from '../room/brain-maps.ts';
import { ASK_FOR_LICENSE } from '../../../../lib/words/license-ask.ts';
import { whoName } from "../../../../lib/who.ts";
import type { CapMap } from '../../../../generated/types.ts';
import type { LiveMap, LiveMaps, LiveCall, LiveClient } from '../provider/types.ts';
import { absentMaps } from '../room/absent-live.ts';
import { jobActs } from '../room/job-live.ts';
import { chromeActs } from '../room/chrome-card-live.ts';
import { uploadActs } from '../upload-maps.ts';
import { maps as roomMaps, messageOf, projectThreadOf, threadOf } from '../room/live.ts';
import type { Message, Thread as RoomThread, ThreadView } from '../room/queries.ts';
import { maps as shellMaps } from '../shell/live.ts';
import { screensNamed } from '../screens-named.ts';
import { CHECK_STEPS } from '../shell/home.ts';
import { moneyOf } from '../shell/util.ts';
import { kind, stage, state } from '../shell/tile.ts';
import type { Ask, CatchUp as ShellCatchUp, Checklist, Hit, Project } from '../shell/types.ts';
import { maps as runMaps } from '../run/live.ts';
import { maps as goalMaps } from '../goal/live.ts';
import { money } from '../money.ts';
import type { Board as GBoard, GoalSnap, Piece as GPiece } from '../goal/queries.ts';
import { maps as mailMaps } from '../mail/live.ts';
import { newKey } from '../forum/outbox.ts';
import type { MailOverview, Need as MNeed, TextsOverview } from '../mail/queries.ts';
import { maps as huddleMaps } from '../huddle/live.ts';
import type { Call } from '../huddle/queries.ts';
import type { AskFull, Asks, Away, Board3, CatchUp, FindResult, BoardItem, Card, Home, LicenseLine, Huddle, Mail, MailNeed, Msg, Piece, ProjectState, Spent, Thread, ThreadRow, Threads, Usage } from './types.ts';
import { skillsMap } from "../skill-list.ts";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const get = (m: LiveMaps, k: string): LiveMap => {
  const x = m.get?.[k];
  if (!x) throw new Error('no desktop map ' + k);
  return x;
};
const act = (m: LiveMaps, k: string): LiveMap => {
  const x = m.act?.[k];
  if (!x) throw new Error('no desktop map ' + k);
  return x;
};
/** The desktop's own output for the same name, run before the phone reshapes it. */
const through = (m: LiveMap, raw: unknown, input: unknown, also?: unknown, call?: LiveCall, client?: LiveClient): unknown => (m.out ? m.out(raw, input, also, call, client) : raw);

const shellProjects = get(shellMaps, 'shell.projects');
const shellAsks = get(shellMaps, 'shell.asks');
const roomThreads = get(roomMaps, 'room.threads');
const roomThread = get(roomMaps, 'room.thread');
const roomOlder = get(roomMaps, 'room.older');
const roomBrief = get(roomMaps, 'room.brief');

export const cardOf = (p: Project): Card => ({ ...(p.traj ? { series: p.traj } : {}), ...(p.ask ? { ask: { id: p.ask.id, q: p.ask.text } } : {}), ...(moneyOf(p) ? { spend: moneyOf(p) } : {}), id: p.id, ...(p.projectId ? { projectId: p.projectId } : {}), n: p.title, ...(p.word ? { word: true, num: p.word } : { num: p.num }), of: p.of, st: stage(p.trend), now: p.line, ...(p.draft ? { draft: true } : {}), ...(p.missed ? { missed: true } : {}), ...(counted(p) ? { facts: p, word: false, st: state(p) } : {}) });

/** Stages passed and days gone are said by the tile's own rule, when the card is drawn: a day number needs the clock of that moment. */
const counted = (p: Project): boolean => kind(p) === 'stops' || kind(p) === 'days';

const licenseOf = (c: Checklist): LicenseLine | null => {
  const open = (...keys: string[]) => c.items.find((x) => !x.done && keys.includes(x.key));
  // a license that stops things comes first; then an AI account, which every agent needs; a reminder with days still to run waits for both
  const stops = open('enter_license', 'license_other');
  const ai = stops ? undefined : open('connect_ai_account');
  if (ai) return { text: CHECK_STEPS[ai.key]!.text, press: true, to: 'ai' };
  const i = stops ?? open('license_grace');
  return i ? { text: CHECK_STEPS[i.key]?.text || i.title, press: i.key !== 'license_other' } : null;
};

/** What each kind of waiting task offers, and the server's own word for yes and no (modules/tasks ACT_KEYS). */
const ANSWERS: Record<string, { ch: [string, string]; yes: string; no: string }> = {
  approve: { ch: ['Allow', 'Deny'], yes: 'approve', no: 'reject' },
  review: { ch: ['Looks good', 'Send back'], yes: 'approve', no: 'send_back' },
  unblock: { ch: ['Done, continue', 'Can\'t do this'], yes: 'resolved', no: 'cannot' },
};
const answersOf = (kind: string) => ANSWERS[kind] ?? ANSWERS['approve']!;

const askOf = (a: Ask, kind?: string): AskFull => ({
  id: a.id,
  ...(kind ? { kind } : {}),
  by: a.by ?? '',
  job: a.project,
  jobN: '',
  q: a.text,
  evS: a.detail ?? '',
  ...(a.urgent ? { urgent: true as const } : {}),
  ...(a.shared ? { shared: true as const } : {}),
  ...(a.see ? { see: a.see } : {}),
  ...(a.stoppedAt === undefined ? {} : { stoppedAt: a.stoppedAt }),
  ...(a.steps ? { steps: true as const } : {}),
  // what a yes would send or make, on one line that opens, as on a computer
  ...(a.goes ? { evT: a.goes.line, ev: [a.goes.to && `To ${a.goes.to}`, a.goes.subject, a.goes.body].filter(Boolean).join('\n\n') } : {}),
  more: [],
  reach: {},
  ...(kind === 'answer'
    ? { ch: [], reply: 'only' as const }
    // a yes with nothing to refuse (your own open task): one button, no choices
    : a.yes && !a.no
    ? { ch: [], only: a.yes, reply: 'none' as const }
    // an agent that stopped: two buttons that do it, nothing to pick first
    : a.yes && a.no && a.stoppedAt !== undefined
    ? { ch: [], only: a.yes, later: a.no.label, reply: 'none' as const }
    // a plan's two words are the ones on its card
    : { ch: (a.steps ? ['Go ahead', 'Change it'] : a.yes && a.no ? [a.yes.label, a.no.label] : answersOf(kind ?? '').ch).map((n): [string, string] => [n, '']), no: 1, reply: 'none' as const }),
  done: 'Done.',
  // as on a computer (asksOf): a request that must be read whole is opened, never answered here
  ...(a.opens ? { ch: [], reply: 'none' as const, open: { kind: a.opens.kind as 'chat' | 'loop', id: a.opens.id }, ...(a.no ? { later: a.no.label } : {}) } : {}),
  ...(a.readIn && (a.readIn.threadId || a.kind !== 'answer') ? { ch: [], reply: 'none' as const, open: a.readIn.threadId ? { kind: 'chat' as const, id: a.readIn.threadId } : { kind: 'project' as const, id: a.project }, ...(a.no && a.kind !== 'work' ? { later: a.no.label } : {}) } : {}),
  // an agent's question is answered here, as on a computer; its chat stays one press away
  ...(a.choices || a.words
    ? {
        ch: (a.choices ?? []).map((c): [string, string] => [c.label, c.detail ?? '']),
        keys: (a.choices ?? []).map((c) => c.key),
        ...(a.multi ? { multi: true } : {}),
        ...(a.words ? { words: true } : {}),
        reply: 'none' as const,
        ...(a.readIn?.threadId ? { open: { kind: 'chat' as const, id: a.readIn.threadId } } : {}),
        ...(a.no ? { later: a.no.label } : {}),
      }
    : {}),
});

const rowOf = (t: RoomThread): ThreadRow => ({ ...(t.unread ? { unread: true as const } : {}), ...(t.main ? { main: true as const } : {}), ...(t.archived ? { archived: true as const } : {}), ...(t.fixed ? { fixed: true as const } : {}), ...(t.hidingOff ? { hidingOff: true as const } : {}), id: t.id, n: t.name, who: t.faces, ...(t.people ? { people: t.people } : {}), ...(t.lead ? { lead: t.lead } : {}), ...(t.oldChat ? { oldChat: t.oldChat } : {}), line: t.state, at: t.moved, st: t.status === 'done' ? 'done' : t.status === 'needs' ? 'needsYou' : 'active', q: t.question ?? '', asks: [], live: null, only: null });

const filesOf = (m: Message): { files?: { name: string; meta: string; id?: string; src?: string }[] } => {
  const files = m.k === 'm' ? (m.blocks ?? []).flatMap((b) => (b.kind === 'file' ? [{ name: b.name, meta: b.meta, ...(b.id ? { id: b.id } : {}), ...(b.src ? { src: b.src } : {}) }] : [])) : [];
  return files.length ? { files } : {};
};

export const msgOf = (m: Message): Msg => {
  if (m.k === 'm') return { ...filesOf(m), k: 'm', id: m.id, by: m.by, ...(m.sentFor ? { sentFor: m.sentFor } : {}), ...(m.passwordHidden ? { passwordHidden: true as const, ...(m.modelSaw ? { modelSaw: m.modelSaw } : {}) } : {}), at: '', ...(m.ts !== undefined ? { ts: m.ts } : {}), t: m.text, ...(m.work ? { work: m.work } : {}), ...(m.saved ? { saved: m.saved } : {}), ...(m.cos ? { cos: m.cos } : {}), ...(m.goal ? { goal: m.goal } : {}), ...(m.calls?.length ? { calls: m.calls } : {}), ...(m.replies ? { replies: m.replies } : {}) };
  if (m.k === 'fail') return { k: 'fail', t: m.text, ...(m.by ? { by: m.by } : {}), ...(m.why ? { why: m.why } : {}), ...(m.ai ? { ai: true as const } : {}), ...(m.go ? { signIn: m.go.label } : {}), ...(m.ways ? { ways: m.ways } : {}), ...(m.fix ? { fix: m.fix } : {}), ...(m.turn ? { turn: m.turn } : {}), ...(m.ask ? { ask: m.ask, askName: m.askName ?? '' } : {}) };
  if (m.k === 'line') return { k: 'note', t: m.text, id: m.id, ...(m.noted ? { noted: m.noted } : {}), ...(m.ran ? { ran: m.ran } : {}), ...(m.wait ? { wait: m.wait } : {}), ...(m.thread ? { to: m.thread } : {}), ...(m.open ? { open: m.open } : {}), ...(m.for ? { for: m.for } : {}), ...(m.ts ? { ts: m.ts } : {}) };
  if (m.k === 'note') return m.fresh ? { k: 'fresh', id: m.id, name: nameAbove(m.text) } : { k: 'note', t: m.text };
  if (m.k === 'ask') return { k: 'ask', ask: m };
  if (m.k === 'job') return { k: 'job', job: m };
  if (m.k === 'brief') return { k: 'brief', brief: m };
  if (m.k === 'old') return { k: 'old', id: m.id, by: m.by, t: m.text, old: m.old };
  return { k: 'note', t: m.k === 'ref' ? m.text : '' };
};

/** A project's head and Overview, in words, from the goal's snapshot (the goal surface's own map). */
const projectOf = (g: GoalSnap): ProjectState => {
  const name = (k: string): string => whoName(k, (g.names ?? {})[k]);
  const or = (xs: string[], none: string): string[] => (xs.length ? xs : [none]);
  const budget = g.budget ? ` of ${money(g.budget)}` : '';
  return {
    id: g.id,
    n: g.sentence,
    lead: g.lead,
    me: g.owner,
    team: [...new Set([g.owner, g.lead, ...(g.team ?? []).map((t) => t.id)])],
    overview: [
      ['Progress', [(g.n > 0 ? `${g.got} of ${g.n} ${g.unit}`.trim() + `. ${g.pace}` : (g.objectives ?? []).map((o) => o.bold + o.rest).join(' ')).trim()]],
      ['Running', or((g.now ?? []).map((x) => `${name(x.who)}: ${x.line}`), 'Nothing is running.')],
      ['Waiting', or(g.waiting ?? [], 'Nothing is waiting.')],
      ['Needs you', or(g.needs ?? [], 'Nothing needs you.')],
    ],
    ...(g.drafted && g.pause?.may ? { draft: true, ...(g.held.length ? { allows: g.held } : {}), leadName: name(g.lead), ...(g.budget ? { budget: money(g.budget) } : {}) } : {}),
    ...(g.spent > 0 ? { spent: `${money(g.spent)}${budget}` } : {}),
    ...(g.automated && g.automated.now > 0 ? { automated: `${g.automated.now}% automated, up from ${g.automated.before}% last week.` } : {}),
  };
};
const pieceOf = (p: GPiece): Piece => ({ id: p.id, t: p.title, agent: p.agent, by: p.by, state: p.state, status: p.status, stand: p.stand, points: p.criteria.map((c): [string, string, 0 | 1] => [c.text, c.how, c.met ? 1 : 0]), owner: p.owner, ...(p.short ? { short: p.short } : {}), ...(p.rest ? { rest: p.rest } : {}) });
const boardOf = (b: GBoard): Board3 => {
  const f = (l: GBoard['facts'][number]): BoardItem => [l.id, l.by, l.at, l.text, l.ev, l.evId, l.evidence];
  return { questions: b.questions.map(f), decisions: b.decisions.map(f), facts: b.facts.map(f) };
};

/** Mail or texts, from the mail surface's own overview. */
const mailOf = (channel: 'mail' | 'texts', o: MailOverview | TextsOverview): Mail => ({
  channel,
  arrived: o.needs.length + o.answered.length + o.filed.length,
  answered: o.answered.length,
  filed: o.filed.length,
  needs: o.needs.map((n: MNeed): MailNeed => ({ id: n.id, who: n.who, org: n.org, subj: n.subj, wait: n.wait, sum: n.sum, why: n.why, ...(n.amber ? { amber: true } : {}), ...(n.stuck ? { stuck: n.stuck } : {}), ...(n.held ? { held: n.held } : {}), thread: n.thread.map((m) => ({ from: m.from, t: m.t, txt: m.txt, ...(m.agent ? { agent: 1 } : {}) })), draft: n.draft, ...(n.chan ? { chan: n.chan } : {}), ...(n.send ? { send: n.send } : {}) })),
  answers: o.answered,
  lead: o.agent?.name ?? '',
  ...(o.partial ? { partial: true } : {}),
  account: 'from' in o ? o.from : '',
});

/** A call in the room, from the huddle surface's own snapshot. */
const huddleOf = (id: string, c: Call): Huddle => ({
  project: { id, n: c.project },
  people: c.cast.map((m) => m.id),
  lines: c.captions.map((l): [string, string, string | null] => [l.who, l.text, null]),
  said: c.captions.length,
  muted: c.muted,
  ended: false,
  changes: c.keeps.map((k) => ({ text: k.text, undone: false })),
  agenda: [],
});

const mailAct = (k: string): LiveMap => {
  const m = mailMaps.get?.[k] ?? mailMaps.act?.[k];
  if (!m) throw new Error('no desktop map ' + k);
  return m;
};

/** Find anything: the shell's search hits, grouped by what they are. */
const KIND_WORDS: Record<string, [string, string]> = { project: ['Projects', 'Project'], agent: ['Agents', 'Agent'], person: ['People', 'Person'], place: ['Places', 'Place'] };
const findOf = (q: string, found: Hit[]): FindResult => {
  const groups: FindResult['groups'] = [];
  // a screen called what was typed stands first
  const screens = screensNamed(q);
  const hits = [...screens, ...found];
  for (const k of screens.length ? ['place', 'project', 'agent', 'person'] : ['project', 'agent', 'person', 'place']) {
    const items = hits.filter((h) => h.kind === k).map((h) => ({ t: h.title, r: h.sub || KIND_WORDS[k]![1], open: h.open ?? { kind: k, id: h.id } }));
    if (items.length) groups.push({ kind: KIND_WORDS[k]![0], items });
  }
  const wait = (found as { reading?: unknown }).reading;
  return { q, groups, ...(typeof wait === 'number' && Number.isInteger(wait) && wait > 0 ? { reading: wait } : {}) };
};

/** Sending work back carries a reason; the server asks for one. */
const reason = (i: unknown): string => str(rec(i)['note']).trim() || 'No reason given';

/** A no to a held act carries only what the person wrote: the agent learns from it as their own words. */
const noOf = (i: unknown): { action: string; note?: string } => {
  const action = answersOf(str(rec(i)['kind'])).no;
  const own = str(rec(i)['note']).trim();
  return action === 'reject' ? { action, ...(own ? { note: own } : {}) } : { action, note: reason(i) };
};

const decide = (verdict: 'approve' | 'reject'): LiveMap => ({
  cap: 'tasks.decide',
  input: (i) => {
    const v = rec(i)['no'] === true ? 'reject' : verdict;
    return { taskId: str(rec(i)['id']), verdict: v, ...(v === 'reject' ? { reason: reason(i) } : {}) };
  },
  out: () => ({ ok: true, done: 'Done.' }),
});

export const maps: LiveMaps = {
  get: {
    ...connectMaps.get,
    ...chatMenuMaps.get,
    // Home: one card per goal, from the shell's map. The counts and the question on a card have no single capability yet (GAPS.md).
    'phone.home': {
      ...shellProjects,
      out: async (raw, i, also): Promise<Home> => ({ space: '', needs: 0, asksApart: true, messages: 0, cards: ((await through(shellProjects, raw, i, also)) as Project[]).map(cardOf), placeholder: 'Ask or start anything' }),
    },
    // the screen button of a chat: who is using Chrome now, and who is in the project, read as the computer reads them
    'shell.chrome': get(shellMaps, 'shell.chrome'),
    'shell.members': get(shellMaps, 'shell.members'),
    'phone.gone': get(shellMaps, 'shell.projects.archived'),
    'phone.made': get(shellMaps, 'shell.faces'),
    'phone.hello': get(shellMaps, 'shell.hello'),
    // new messages: the same read as the number at the top of the computer
    'phone.unread': get(shellMaps, 'shell.count.messages'),
    'phone.reminders': get(shellMaps, 'shell.reminders'),
    // the line about a file an agent was asked about, asked under the computer's name so both Homes use one reader
    'shell.file_work': get(shellMaps, 'shell.file_work'),
    // the ideas nobody asked for, under the computer's names too: one card for both
    'shell.look': get(shellMaps, 'shell.look'),
    // the license line of Home: the same steps and words as the computer's (home.checklist)
    'phone.license': {
      ...get(shellMaps, 'shell.checklist'),
      out: async (raw, i): Promise<LicenseLine | null> => licenseOf(await through(get(shellMaps, 'shell.checklist'), raw, i) as Checklist),
    },
    // the ask: what needs the person, from the shell's map (tasks.needs_you)
    'phone.asks': {
      ...shellAsks,
      out: async (raw, i, _also, call): Promise<Asks> => {
        // a row a role-mate already answered is news, not something that needs you
        const items = (Array.isArray(rec(raw)['items']) ? (rec(raw)['items'] as unknown[]) : []).map(rec).filter((x) => x['handledBy'] === undefined);
        const kinds = new Map(items.map((x) => [str(rec(x['task'])['id']), str(rec(x['task'])['kind'])] as const));
        const waiting = await through(shellAsks, { ...rec(raw), items }, i) as Ask[];
        // a held act names no goal or project: the chat it was asked in does
        await Promise.all(waiting.filter((a) => !a.project && a.chat && call).map(async (a) => {
          const t = rec(rec(await call!('threads.get', { threadId: a.chat }).catch(() => null))['thread']);
          const of = str(t['scopeType']) === 'goal' ? str(t['scopeId']) : str(t['projectId']);
          if (of) a.project = of;
        }));
        const asks = waiting.map((a) => askOf(a, kinds.get(a.id)));
        return { asks, total: asks.length };
      },
    },
    // what this person set aside: read as on a computer, shown here by name only
    'phone.aside': {
      ...get(shellMaps, 'shell.aside'),
      out: async (raw, i, also, call) => ((await through(get(shellMaps, 'shell.aside'), raw, i, also, call)) as Ask[]).map((a) => ({ id: a.id, title: a.text })),
    },
    // an app asking to join stands with the questions; it is answered on the Allow page, where its number is typed
    'phone.waiting': {
      ...get(shellMaps, 'shell.waiting'),
      out: async (raw, i) => {
        const w = await through(get(shellMaps, 'shell.waiting'), raw, i) as { listening: boolean; asks: Ask[] };
        return { listening: w.listening, asks: w.asks.map((a): AskFull => ({ ...askOf(a), ch: [], reply: 'none', open: { kind: 'link', id: a.link! } })) };
      },
    },
    // threads and a thread: the room's own maps
    'phone.threads': {
      cap: roomThreads.cap,
      // picked out of the Space's newest chats, so ask for as many as the server gives: the room's 40 hides most of a busy project
      input: (i: unknown) => ({ ...(roomThreads.input!({ project: str(rec(i)['id']) }) as Record<string, unknown>), limit: 500 }),
      out: async (raw, i, also, call): Promise<Threads> => {
        const rows = (await through(roomThreads, raw, { project: str(rec(i)['id']) }, also, call) as RoomThread[]).map(rowOf);
        const needs = rows.filter((r) => r.st === 'needsYou');
        return { project: { id: str(rec(i)['id']), n: str(rec(i)['id']) }, threads: rows, ...(needs.length === 1 ? { straightTo: needs[0]!.id } : {}), ...(rec(raw)['next'] ? { more: true } : {}) };
      },
    },
    'phone.brief': {
      cap: roomBrief.cap,
      input: (i: unknown) => roomBrief.input!({ thread: str(rec(i)['id']).split(':')[1] ?? '' }),
      out: roomBrief.out!,
    },
    'phone.older': {
      cap: roomOlder.cap,
      ...(roomOlder.input ? { input: roomOlder.input } : {}),
      out: async (raw, i, also, call, client) => {
        const r = (await through(roomOlder, raw, i, also, call, client)) as { messages: Message[]; before: number | null };
        return { messages: r.messages.map(msgOf), before: r.before };
      },
    },
    'phone.thread': {
      cap: roomThread.cap,
      gone: SHUT_VIEW,
      ...(roomThread.input ? { input: (i: unknown) => roomThread.input!({ thread: str(rec(i)['id']).split(':')[1] ?? '' }) } : {}),
      out: async (raw, i, also, call, client): Promise<Thread> => {
        const [pid = '', tid = ''] = str(rec(i)['id']).split(':');
        const v = await through(roomThread, raw, { thread: tid }, also, call, client) as ThreadView;
        return { project: { id: pid, n: pid }, thread: { ...rowOf(v.thread), id: tid }, messages: v.messages.map(msgOf), ...(v.older !== undefined ? { older: v.older } : {}) };
      },
    },
    // a project's own chats, asked for by project: the newest 100, not the Space's newest 40 filtered
    // the chat's approval card reads its request with the room's own reads
    // the reply being written and its Stop: the computer chat's own (engine.live_turns, engine.stop)
    'room.places': get(roomMaps, 'room.places'),
    'room.space': get(roomMaps, 'room.space'),
    'room.live': get(roomMaps, 'room.live'),
    'room.kept': get(roomMaps, 'room.kept'),
    'room.running': get(roomMaps, 'room.running'),
    'room.work': get(roomMaps, 'room.work'),
    'room.hold': get(roomMaps, 'room.hold'),
    'room.install.plan': get(roomMaps, 'room.install.plan'),
    'room.command.where': get(roomMaps, 'room.command.where'),
    'room.command.tail': get(roomMaps, 'room.command.tail'),
    'room.need.key': get(roomMaps, 'room.need.key'),
    'room.voice': get(roomMaps, 'room.voice'),
    'room.need.connect': get(roomMaps, 'room.need.connect'),
    'room.connect.told': get(roomMaps, 'room.connect.told'),
    'room.need.access': get(roomMaps, 'room.need.access'),
    'room.hold.text': get(roomMaps, 'room.hold.text'),
    'room.hold.key': get(roomMaps, 'room.hold.key'),
    'room.hold.bind': get(roomMaps, 'room.hold.bind'),
    'room.signin.who': get(roomMaps, 'room.signin.who'),
    'room.signin.term': get(roomMaps, 'room.signin.term'),
    ...absentMaps.get,
    'phone.goal': get(roomMaps, 'room.goal'),
    'phone.goalCount': get(roomMaps, 'room.goalcount'),
    'phone.goalStates': get(roomMaps, 'room.goalstates'),
    'phone.pause': get(roomMaps, 'room.pause'),
    'phone.record': get(roomMaps, 'room.record'),
    'phone.channel': get(roomMaps, 'room.channel'),
    'phone.projectThreads': {
      cap: get(roomMaps, 'room.project.threads').cap,
      input: (i) => get(roomMaps, 'room.project.threads').input!({ projectId: str(rec(i)['projectId']), tzOffsetMin: rec(i)['tzOffsetMin'] }),
      out: async (raw, i): Promise<Threads> => {
        const rows = (await through(get(roomMaps, 'room.project.threads'), raw, i) as RoomThread[]).map(rowOf);
        const needs = rows.filter((r) => r.st === 'needsYou');
        return { project: { id: str(rec(i)['id']), n: str(rec(i)['id']) }, threads: rows, ...(needs.length === 1 ? { straightTo: needs[0]!.id } : {}), ...(rows.length >= 100 ? { more: true } : {}) };
      },
    },
    // one agent's threads, and your one chat with it, which is not among them
    'phone.agentThreads': {
      cap: 'threads.list_with_state',
      input: (i) => ({ agentId: str(rec(i)['agentId']), state: 'all', withArchived: true, tzOffsetMin: Number(rec(i)['tzOffsetMin']) || 0, limit: 100 }),
      out: (raw, i): Threads => {
        const o = raw as CapMap['threads.list_with_state']['out'] & { main?: string };
        const rows = o.threads.map((t) => rowOf(projectThreadOf(t)));
        return { project: { id: 'c', n: '' }, agent: str(rec(i)['agentId']), threads: rows, ...(o.main ? { main: o.main } : {}), ...(rows.length >= 100 ? { more: true } : {}) };
      },
    },
    // a project's pages: the goal surface's own maps
    'phone.project': { ...get(goalMaps, 'goal.snap'), out: async (raw, i, also, call) => projectOf(await through(get(goalMaps, 'goal.snap'), raw, i, also, call) as GoalSnap) },
    'phone.plan': { ...get(goalMaps, 'goal.pieces'), out: async (raw, i, also, call) => (await through(get(goalMaps, 'goal.pieces'), raw, i, also, call) as GPiece[]).map(pieceOf) },
    'phone.board': { ...get(goalMaps, 'goal.board'), out: async (raw, i, also, call) => boardOf(await through(get(goalMaps, 'goal.board'), raw, i, also, call) as GBoard) },
    // mail and texts: the mail surface's own maps
    'phone.mail': { ...get(mailMaps, 'mail.overview'), out: async (raw, i, also, call) => mailOf('mail', await through(get(mailMaps, 'mail.overview'), raw, i, also, call) as MailOverview) },
    'phone.texts': { ...get(mailMaps, 'texts.overview'), out: async (raw, i) => mailOf('texts', await through(get(mailMaps, 'texts.overview'), raw, i) as TextsOverview) },
    'phone.mailState': get(mailMaps, 'mail.state'),
    'phone.mailMine': get(mailMaps, 'mail.mine'),
    // the huddle: the huddle surface's call snapshot
    'phone.huddle': { ...get(huddleMaps, 'huddle.call'), out: async (raw, i) => huddleOf(str(rec(i)['id']), await through(get(huddleMaps, 'huddle.call'), raw, i) as Call) },
    // what a project cost: the engine's own spend answer, micros to dollars, zero rows dropped
    'phone.spent': {
      cap: 'engine.spend.by_project',
      input: (i) => ({ projectId: str(rec(i)['id']) }),
      out: (raw, i): Spent => {
        const o = raw as CapMap['engine.spend.by_project']['out'];
        const usd = (m: number): string => `$${Math.round((m / 1e6) * 100) / 100}`;
        // newer answers carry thread titles and what the shown threads leave out; older ones carry ids only
        const other = (o as { otherMicros?: number }).otherMicros ?? 0;
        const keep = <T extends { micros: number }>(xs: T[]): T[] => xs.filter((x) => x.micros > 0);
        return { project: { id: str(rec(i)['id']), n: (o as { name?: string }).name || str(rec(i)['id']) }, total: o.totalMicros > 0 ? usd(o.totalMicros) : '', byTool: keep(o.byTool).map((x): [string, string] => [x.tool, usd(x.micros)]), byThread: [...keep(o.byThread).map((x): [string, string] => [(x as { title?: string }).title || x.threadId, usd(x.micros)]), ...(other > 0 ? ([['Other', usd(other)]] as Array<[string, string]>) : [])] };
      },
    },
    // Usage's money: every project the person can see, summed and named, from the engine's own answer. Minutes are not counted by the product yet, so they are absent, not zero.
    'phone.usage': {
      cap: 'engine.spend.by_space',
      input: () => ({}),
      out: (raw): Usage => {
        const o = raw as { totalMicros: number; byProject: Array<{ projectId: string; name: string; micros: number }>; noProjectMicros?: number };
        const usd = (m: number): string => `$${Math.round((m / 1e6) * 100) / 100}`;
        const by = o.byProject.filter((x) => x.micros > 0).sort((a, b) => b.micros - a.micros).map((x): [string, string] => [x.name || x.projectId, usd(x.micros)]);
        const none = o.noProjectMicros ?? 0;
        if (none > 0) by.push(['No project', usd(none)]);
        return { ...(o.totalMicros > 0 ? { spent: usd(o.totalMicros), spentFor: 'this month' } : {}), spentBy: by, rows: [], give: [] };
      },
    },
    // Away and the catch-up: the shell's own reads, each drawn when it answers
    'phone.away': { ...get(shellMaps, 'shell.away.state'), out: async (raw, i): Promise<Away> => ({ away: ((await through(get(shellMaps, 'shell.away.state'), raw, i)) as { away: boolean }).away }) },
    'phone.catchup': {
      ...get(shellMaps, 'shell.catchup'),
      out: async (raw, i): Promise<CatchUp | null> => {
        const c = (await through(get(shellMaps, 'shell.catchup'), raw, i)) as ShellCatchUp | null;
        if (!c) return null;
        return { ...(c.id ? { id: c.id } : {}), needs: c.asks.slice(0, 3).map((a) => ({ id: a.id, t: a.text, urgent: false, l: a.detail ?? '' })), more: Math.max(0, c.asks.length - 3), done: c.did.map((d) => ({ id: d.id, t: d.text, undone: false })), changed: c.changed.map((x) => x.text) };
      },
    },
    // Find anything: the shell's search
    'phone.find': { ...get(shellMaps, 'shell.search'), out: async (raw, i, also, call) => findOf(str(rec(i)['q']), (await through(get(shellMaps, 'shell.search'), raw, i, also, call)) as Hit[]) },
    'phone.chats': get(shellMaps, 'shell.chats'),
    'phone.old_chats': get(shellMaps, 'shell.old_chats'),
    'phone.old_full': get(roomMaps, 'room.old_full'),
    'phone.people': get(shellMaps, 'shell.people'),
    // Running is the desktop board's own map
    'run.board': get(runMaps, 'run.board'),
    // words typed on Home start a chat with the Assistant, the way the computer's Home does
    // who you are; the Spaces are the device's own (session.spaces, joined in screens.ts)
    'phone.account': {
      cap: 'identity.whoami',
      also: { cap: 'notifications.away.get', input: () => ({}) },
      out: (raw, _i, away) => ({ name: str(rec(raw)['name']), email: rec(raw)['emailVerified'] === false ? '' : str(rec(raw)['email']), spaces: [], away: rec(away)['away'] === true }),
    },
    'phone.accounts': get(shellMaps, 'shell.accounts'),
    'phone.assistant': get(shellMaps, 'shell.assistant'),
    'phone.skills': skillsMap,
    'phone.homeQuestion': homeQuestionMap,
    'phone.answering': answering,
    'phone.agentRow': { cap: 'agents.get', input: (i) => ({ agentId: (i as { id: string }).id }), out: (a) => (a as { agent: unknown }).agent },
    'phone.folder_notes': folderNotesMap,
    'phone.role': { cap: 'spaces.switcher', input: () => ({}), out: (a) => (a as { role: string }).role },
  },
  act: {
    ...connectMaps.act,
    'phone.rename': { cap: 'agents.update', input: (i) => ({ agentId: (i as { id: string }).id, patch: { name: (i as { name: string }).name } }), out: () => ({ ok: true }) },
    ...chatMenuMaps.act,
    'phone.assign': { ...act(goalMaps, 'goal.assign'), input: (i) => act(goalMaps, 'goal.assign').input!({ id: str(rec(i)['id']), piece: str(rec(i)['piece']), to: str(rec(i)['to']) }) },
    'phone.boardAdd': { ...act(goalMaps, 'goal.board.add'), input: (i) => act(goalMaps, 'goal.board.add').input!({ id: str(rec(i)['id']), kind: str(rec(i)['kind']), text: str(rec(i)['text']) }) },
    'phone.mailSend': { ...mailAct('mail.send'), input: (i, call) => mailAct('mail.send').input!({ ...rec(i), key: str(rec(i)['key']) || newKey() }, call) },
    'phone.textSend': { ...mailAct('text.send'), input: (i, call) => mailAct('text.send').input!({ ...rec(i), key: str(rec(i)['key']) || newKey() }, call) },
    'phone.mailUnsend': mailAct('mail.undo'),
    // Undo of Leave it has no capability on a live Space (GAPS.md)
    'phone.mailLeave': { ...mailAct('mail.discard'), input: (i) => { const m = mailAct('mail.discard'); const x = ({ id: str(rec(i)['id']), send: rec(i)['send'] }); return m.input ? m.input(x) : x; }, out: () => ({ ok: true }) },
    ...uploadActs,
    'phone.setAway': act(shellMaps, 'shell.away'),
    'shell.look.set': act(shellMaps, 'shell.look.set'),
    'shell.look.mark': act(shellMaps, 'shell.look.mark'),
    'shell.look.missed': act(shellMaps, 'shell.look.missed'),
    'shell.look.run': act(shellMaps, 'shell.look.run'),
    'phone.askAside': act(shellMaps, 'shell.aside.put'),
    'phone.askBack': act(shellMaps, 'shell.aside.back'),
    'phone.clearAway': act(shellMaps, 'shell.away.clear'),
    'phone.undoDone': act(shellMaps, 'shell.undo'),
    'phone.reminder.seen': act(shellMaps, 'shell.reminder.seen'),
    'phone.catchRead': { ...act(shellMaps, 'shell.catchup.seen'), input: (i) => act(shellMaps, 'shell.catchup.seen').input!({ id: str(rec(i)['id']) }), out: () => ({ ok: true }) },
    // a held act or request is answered with tasks.act; only a work hand-in is decided with tasks.decide (the click picks by the ask's kind)
    'room.answer': roomMaps.act!['room.answer']!,
    'room.answer.question': roomMaps.act!['room.answer.question']!,
    'room.question.put_away': roomMaps.act!['room.question.put_away']!,
    'room.hold.put_away': roomMaps.act!['room.hold.put_away']!,
    'room.hold.bring_back': roomMaps.act!['room.hold.bring_back']!,
    'room.unkeep': act(roomMaps, 'room.unkeep'),
    'room.ask-again': act(roomMaps, 'room.ask-again'),
    'room.install.apply': act(roomMaps, 'room.install.apply'),
    'room.command.open': act(roomMaps, 'room.command.open'),
    'room.command.run': act(roomMaps, 'room.command.run'),
    'room.command.type': act(roomMaps, 'room.command.type'),
    'room.command.stop': act(roomMaps, 'room.command.stop'),
    'room.key.give': act(roomMaps, 'room.key.give'),
    'room.key.no': act(roomMaps, 'room.key.no'),
    'room.connect.give': act(roomMaps, 'room.connect.give'),
    'room.voice.mine': act(roomMaps, 'room.voice.mine'),
    'room.voice.space': act(roomMaps, 'room.voice.space'),
    'room.connect.ask': act(roomMaps, 'room.connect.ask'),
    'room.connect.again': act(roomMaps, 'room.connect.again'),
    'room.key.folder': act(roomMaps, 'room.key.folder'),
    'room.access.give': act(roomMaps, 'room.access.give'),
    'room.access.no': act(roomMaps, 'room.access.no'),
    'room.turnon': roomMaps.act!['room.turnon']!,
    ...jobActs,
    // the approval card is the room's own, so every button on it needs its way here too (card-acts.test.ts)
    ...chromeActs,
    'room.allow.set': act(roomMaps, 'room.allow.set'),
    'room.offer.answer': act(roomMaps, 'room.offer.answer'),
    'room.hold.edit': act(roomMaps, 'room.hold.edit'),
    'room.stop': act(roomMaps, 'room.stop'),
    'room.signin.take': act(roomMaps, 'room.signin.take'),
    'room.signin.give': act(roomMaps, 'room.signin.give'),
    'room.signin.term.take': act(roomMaps, 'room.signin.term.take'),
    'room.signin.term.give': act(roomMaps, 'room.signin.term.give'),
    'room.signin.input': act(roomMaps, 'room.signin.input'),
    'room.background': act(roomMaps, 'room.background'),
    'room.running.stop': act(roomMaps, 'room.running.stop'),
    'room.viewing': act(roomMaps, 'room.viewing'),
    'room.look.mark': act(roomMaps, 'room.look.mark'),
    'room.seen': act(roomMaps, 'room.seen'),
    'room.plan.approve': roomMaps.act!['room.plan.approve']!,
    'room.plan.reject': roomMaps.act!['room.plan.reject']!,
    // a held act or request is answered with tasks.act
    'phone.approve': {
      cap: 'tasks.act',
      input: (i) => {
        const k = answersOf(str(rec(i)['kind']));
        const own = str(rec(i)['key']);
        const note = own === 'dismiss' ? str(rec(i)['note']) : '';
        return { taskId: str(rec(i)['id']), ...(rec(i)['no'] === true ? noOf(i) : { action: own || k.yes }), ...answerGiven(rec(i)), ...(note ? { note } : {}) };
      },
      out: () => ({ ok: true, done: 'Done.' }),
    },
    // an answer in the person's own words to a question (the note is the answer)
    'phone.reply': { cap: 'tasks.act', input: (i) => ({ taskId: str(rec(i)['id']), action: 'answer', note: str(rec(i)['text']) }), out: () => ({ ok: true, done: 'Sent.' }) },
    'phone.decide': decide('approve'),
    'phone.reject': { cap: 'tasks.act', input: (i) => ({ taskId: str(rec(i)['id']), ...noOf(i) }), out: () => ({ ok: true, done: 'Done.' }) },
    'phone.rejectWork': decide('reject'),
    'phone.newThread': {
      cap: act(roomMaps, 'room.thread.new').cap,
      input: (i) => act(roomMaps, 'room.thread.new').input!(i),
      out: async (raw) => ({ id: str(rec(await through(act(roomMaps, 'room.thread.new'), raw, {}))['thread']) }),
    },
    'phone.chatStart': act(shellMaps, 'shell.chat.start'),
    'phone.chatMain': act(shellMaps, 'shell.chat.main'),
    'phone.agentChat': {
      cap: 'chat.start',
      input: (i) => ({ kind: 'chat', agentIds: [str(rec(i)['agentId'])], idempotencyKey: str(rec(i)['key']) }),
      out: (raw) => ({ threadId: (raw as CapMap['chat.start']['out']).thread.threadId }),
    },
    'phone.oldContinue': act(shellMaps, 'shell.old_work.continue'),
    ...absentMaps.act,
    'phone.retry': get({ get: roomMaps.act! }, 'room.retry'),
    'phone.run_on_server': get({ get: roomMaps.act! }, 'room.run_on_server'),
    'phone.run_here': get({ get: roomMaps.act! }, 'room.run_here'),
    'room.place.set': get({ get: roomMaps.act! }, 'room.place.set'),
    'phone.allow_changes': get({ get: roomMaps.act! }, 'room.allow_changes'),
    'phone.untrash': get({ get: roomMaps.act! }, 'room.untrash'),
    'phone.goalStart': get({ get: roomMaps.act! }, 'room.goal.start'),
    'phone.goalExtend': act(shellMaps, 'shell.extend'),
    'phone.goalClose': act(shellMaps, 'shell.close'),
    'phone.homeSay': homeSayMap,
    'phone.askLicense': { cap: 'chat.post', input: (i) => ({ threadId: (i as { thread: string }).thread, body: ASK_FOR_LICENSE, idempotencyKey: crypto.randomUUID() }), out: () => ({ ok: true }) },
    'phone.say': {
      cap: act(roomMaps, 'room.send').cap,
      input: (i, call, client) => act(roomMaps, 'room.send').input!({ thread: str(rec(i)['thread']).split(':')[1] ?? '', text: str(rec(i)['text']), key: str(rec(i)['key']), files: rec(i)['files'], onStored: rec(i)['onStored'] }, call, client),
      out: () => ({ ok: true }),
    },
  },
  stream: { ...roomMaps.stream },
};

void threadOf;
void messageOf;
