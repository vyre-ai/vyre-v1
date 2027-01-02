import type { FileLine } from '../shell/types.ts';
import { offersGoal } from '../goal/offer.ts';
import { nameOf } from './threads.ts';
import { agentOf, ofChat } from './agent-chats.ts';
import { initials } from '../welcome/you.ts';
import type { ShortName } from '../shorter.ts';
import { createOpened, keepViewing } from '../room/opened.ts';
import { ifShut, isShut, refusesMe, SHUT_PROJECT } from '../provider/shut.ts';
import { esc } from '../esc.ts';
// What each screen of the phone reads, and how its data becomes markup. The state of what is open lives in the surface; the data lives here in one object.
import { currentZones, deviceZone, offsetMinAt } from '../../../../lib/zones.ts';
import type { SurfaceCtx } from '../surface.ts';
import { viewAccount, viewSpaces } from './account.ts';
import { viewAsk, whoAsks } from './ask.ts';
import type { AskUi } from './ask.ts';
import { viewDoor } from './door.ts';
import { viewFind } from './find.ts';
import { findPage, readChats, type Chats } from './chat-find.ts';
import { keepSeen } from './seen.ts';
import { viewHuddle, viewRing } from './huddle.ts';
import type { HuddleUi } from './huddle.ts';
import { viewHome, withAsks } from './home.ts';
import { viewLock } from './lock.ts';
import type { Board as RunBoard } from '../run/types.ts';
import { viewRunning } from './running.ts';
import { viewMail } from './mail.ts';
import type { MailUi } from './mail.ts';
import { viewProject } from './project.ts';
import type { ProjectUi } from './project.ts';
import { viewSettings } from './settings.ts';
import { viewSkills } from './skills.ts';
import { viewSpent } from './spent.ts';
import { viewTalk } from './talk.ts';
import { viewUsage } from './usage.ts';
import type { SkillsUi } from './skills.ts';
import type { SettingsUi } from './settings.ts';
import { keepNames, person, viewThread, viewThreads } from './threads.ts';
import { timed } from './said-at.ts';
import type { People } from './threads.ts';
import { whoAnswers } from './answers.ts';
import { findAbsent } from '../room/absent.ts';
import { fillKept } from '../room/kept-read.ts';
import { oldWordsFromMessages } from '../room/old-words.ts';
import type { OldArchiveMessage } from '../room/old-words.ts';
import { followName } from './renamed.ts';
import type { PauseState } from '../pause.ts';
import { goalsIn, noteDraft, readDrafts } from '../start.ts';
import { readStarts, withStarts } from './starts.ts';
import { viewChatMenu, type MenuUi } from './chatmenu.ts';
import { listKeys, markGone, marked, sheetAt } from './archive.ts';
import type { Account, AskFull, Asks, Away, CatchUp, Door, FindResult, Home, LicenseLine, Knows, Lock, Mail, Board3, Huddle, Piece, ProjectState, Ring, Settings, Spent, Thread, ThreadRow, Threads, Usage } from './types.ts';

/** A name that cannot be read is left out, but a lost line is no answer: then the whole screen is read again. */
const orNull = (e: unknown): null => {
  if ((e as { code?: string } | null)?.code === 'network') throw e;
  return null;
};

/** Which read lists this project's chats: by its project where it has one, else the chats that carry this id. */
interface ChatsRead {
  name: string;
  input: Record<string, unknown>;
  goal: string;
  /** The list itself: already on its way when the id was not known to be a project. */
  list: () => Promise<unknown>;
}

async function chatsOf(ctx: SurfaceCtx, id: string): Promise<ChatsRead> {
  if (id.startsWith('agt_')) {
    const input = { agentId: id, tzOffsetMin: offsetMinAt(ctx.now(), deviceZone()) };
    return { name: 'phone.agentThreads', input, goal: '', list: () => ctx.data.get('phone.agentThreads', input) as Promise<unknown> };
  }
  const plain = id.startsWith('c:') || id.startsWith('prj_');
  // the chats that carry a plain id are read while the id is still checked for being a goal, so the common case does not wait for two reads in turn
  const read = plain ? null : (ctx.data.get('phone.threads', { id }) as Promise<unknown>);
  // the read is kept as a result so a project id that loses the race leaves no rejection behind
  const guess = read ? read.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error })) : null;
  const goal = plain ? null : ((await ctx.data.get('phone.goal', { id }).catch(orNull)) as { projectId?: string } | null);
  // a project with no goal is named by its own id, and its chats are asked for the same way
  const projectId = goal?.projectId ?? (id.startsWith('prj_') ? id : '');
  if (projectId) {
    const input = { id, projectId, tzOffsetMin: offsetMinAt(ctx.now(), deviceZone()) };
    return { name: 'phone.projectThreads', input, goal: goal ? id : '', list: () => ctx.data.get('phone.projectThreads', input) as Promise<unknown> };
  }
  const list = async (): Promise<unknown> => {
    if (!guess) return ctx.data.get('phone.threads', { id });
    const r = await guess;
    if (!r.ok) throw r.error;
    return r.value;
  };
  return { name: 'phone.threads', input: { id }, goal: goal ? id : '', list };
}

export const VIEWS = ['threads', 'thread', 'ask', 'lock', 'account', 'settings', 'mail', 'find', 'running', 'skills', 'work', 'huddle', 'ring', 'usage', 'door', 'project', 'spent', 'talk'];

/** The answers the screens drew from, by name. */
export interface Data {
  /** The license line of Home. */
  license?: LicenseLine | null;
  /** The agents somebody made. */
  made?: Home['made'];
  gone?: Home['gone'];
  aside?: Home['aside'];
  hello?: Home['hello'];
  /** The signed-in person's name and their space's, "" until read. */
  me: string;
  space: string;
  home: Home | null;
  fileLine: FileLine | null;
  ideas: string;
  /** the strip above Home's box, ready drawn */
  asked: string;
  /** Each part of Home draws when its own answer has come back. */
  away: Away | null;
  catchup: CatchUp | null;
  /** Catch-up items the server has said yes to undoing: it keeps them in the list, so the page says it. */
  undone: Set<string>;
  threads: Threads | null;
  thread: Thread | null;
  /** Who is who, for the names beside messages. */
  people: People;
  asks: Asks | null;
  /** Goals that wait for this person to start them. */
  starts?: AskFull[];
  lock: Lock | null;
  account: Account | null;
  settings: Settings | null;
  mail: Mail | null;
  find: FindResult | null;
  chats: Chats;
  /** New chat messages, the computer's own count; null until read. */
  unread: number | null;
  running: RunBoard | null;
  knows: Knows | null;
  huddle: Huddle | null;
  ring: Ring | null;
  usage: Usage | null;
  door: Door | null;
  project: ProjectState | null;
  plan: Piece[] | null;
  spent: Spent | null;
  board: Board3 | null;
}
export const emptyData = (): Data => ({ me: '', space: '', home: null, fileLine: null, ideas: '', asked: '', away: null, catchup: null, undone: new Set(), threads: null, thread: null, people: { me: '', names: {} }, asks: null, lock: null, account: null, settings: null, mail: null, find: null, chats: { rows: [], people: {} }, running: null, knows: null, huddle: null, ring: null, usage: null, door: null, project: null, plan: null, spent: null, board: null, unread: null });

/** What the person has open, per screen. */
export interface Ui {
  /** The account page was opened by the space name, so it draws Spaces and not the account. */
  goSheet?: boolean;
  ask: AskUi;
  mail: MailUi;
  settings: SettingsUi;
  doneOpen: boolean;
  /** The row of a list that is slid open to show Archive. */
  swiped: string;
  /** Threads archived or brought back on this screen since its list was read. */
  marks: Record<string, ThreadRow>;
  lockOpen: boolean;
  /** The list under your picture on Home. */
  /** The nav menu (all sections) is open. */
  draft: string;
  /** The chat whose title may be pressed to rename it (its "project:thread"). */
  renamable?: string;
  /** The work screen of the chat on screen, while one of its agents uses Chrome. */
  chrome?: string;
  /** an agent of the open chat still named by its description, and the name one press gives it */
  shorter?: (ShortName & { thread: string }) | null;
  /** the quiet line under the box of the chat now drawn (follows.ts) */
  follows?: string;
  /** cards in the open chat that were put away, so the box does not answer them */
  away?: ReadonlySet<string>;
  /** The chat that was last asked whether it may be renamed. */
  asked?: string;
  /** The chat's own menu, while it is open. */
  menu: MenuUi | null;
  /** Why the last words were not sent; "" otherwise. */
  note: string;
  /** What the server refused, for a press that has no line of its own; "" otherwise. */
  oops: string;
  /** Message groups opened in a thread. */
  open: Record<string, boolean>;
  straightDone: boolean;
  /** What was typed in Find anything. */
  q: string;
  skills: SkillsUi;
  huddle: HuddleUi;
  /** The page in front of the app in view, and the one line it says after a choice. */
  door: { id: string; note: string };
  project: ProjectUi;
}

const askLine = (r: ThreadRow): string => (r.urgent ? 'Urgent ' : '') + (r.q || '');

export function bodyOf(v: string, D: Data, u: Ui, clock: () => number = () => 0): string {
  if (D.thread) D = { ...D, thread: timed(D.thread, D.people.me, clock(), currentZones().space) };
  const gone = !!D.away?.away;
  const home = D.home ? viewHome(withAsks({ ...D.home, space: D.home.space || D.space, ...(gone ? { awaySince: D.away?.since ?? '' } : {}), ...(gone && D.catchup ? { catchup: { ...D.catchup, done: D.catchup.done.map((d) => ({ ...d, undone: d.undone || D.undone.has(d.id) })) } } : {}), ...(D.made?.length ? { made: D.made } : {}), ...(D.aside?.length ? { aside: D.aside, asideOpen: !!u.open?.['aside'] } : {}), ...(D.gone?.length ? { gone: D.gone, goneOpen: !!u.open?.[listKeys('home').arch] } : {}), ...(u.swiped ? { swiped: u.swiped } : {}), ...(D.hello ? { hello: D.hello } : {}), ...(D.license ? { license: D.license } : {}), ...(D.fileLine ? { file: D.fileLine } : {}), ...(D.ideas ? { ideas: D.ideas } : {}), ...(D.asked ? { asked: D.asked } : {}), ...(D.unread !== null ? { messages: D.unread, chats: true as const } : {}) }, withStarts(D.asks, D.starts)), u.draft, D.me ? `<span class="vf" data-size="34" style="--s:34px">${esc(initials(D.me))}</span>` : person('jordan', 34), clock) + viewChatMenu(u.menu, 'home') : '';
  if (v === 'spent') return D.spent ? viewSpent(D.spent) : '';
  if (v === 'talk') return viewTalk(u.note);
  if (v === 'project') return D.project && D.plan && D.board ? viewProject(D.project, D.plan, D.board, u.project) : '';
  if (v === 'usage') return D.usage ? viewUsage(D.usage) : '';
  if (v === 'door') return D.door ? viewDoor(D.door, u.door.note) : '';
  if (v === 'huddle') return D.huddle ? viewHuddle(D.huddle, u.huddle) : '';
  if (v === 'ring') return D.ring ? viewRing(D.ring) : '';
  if (v === 'skills') return D.knows ? viewSkills(D.knows, u.skills) : '';
  if (v === 'running') return D.running ? viewRunning(D.running) : '';
  if (v === 'find') return D.find ? viewFind(markGone(D.find, D.gone ?? []), u.q, D.space, { swiped: u.swiped, archived: !!u.open[listKeys('chats').arch] }) + viewChatMenu(u.menu, sheetAt(null)) : '';
  if (v === 'mail') return D.mail ? viewMail(D.mail, u.mail) : '';
  if (v === 'settings') return D.settings ? viewSettings(D.settings, u.settings) : '';
  if (v === 'account') return D.home && D.account ? home + (u.goSheet ? viewSpaces(D.account) : viewAccount(D.away?.away && D.away.since ? { ...D.account, awaySince: D.away.since } : D.account)) : '';
  if (v === 'ask') return D.asks ? viewAsk(withStarts(D.asks, D.starts)!, u.ask, clock) : '';
  if (v === 'lock') return D.lock ? viewLock(D.lock, u.lockOpen) : '';
  if (v === 'threads') {
    if (!D.threads) return '';
    const keys = listKeys(D.threads.project.id);
    const list = { ...D.threads, threads: marked(D.threads.threads, u.marks) };
    return viewThreads(list, u.doneOpen, askLine, D.people, u.draft, { swiped: u.swiped, folded: !!u.open[keys.fold], archived: !!u.open[keys.arch] }) + viewChatMenu(u.menu, sheetAt(D.threads));
  }
  if (v === 'thread') return D.thread ? viewThread(D.thread, u.open, u.draft, D.people, u.renamable === D.thread.project.id + ':' + D.thread.thread.id, u.shorter?.thread === D.thread.thread.id ? u.shorter : null, u.away, u.chrome, u.follows, D.asks, u.ask) + viewChatMenu(u.menu, D.thread.project.id + ':' + D.thread.thread.id, { people: D.people, messages: D.thread.messages }) : '';
  return home;
}

export interface Env {
  ctx(): SurfaceCtx;
  tokens(): string[];
  D: Data;
  u: Ui;
  render(): void;
  /** Hand over how to stop watching what this screen watches. */
  setOff(fn: () => void): void;
  /** the open chat is not this person's to read any more */
  /** The screen in view is not this person's to read any more: the chat's sentence unless another is given. */
  shut(why?: string): void;
  /** The server has answered again: what waited for the line may go now. */
  back?(): void;
}

const nameIn = (x: unknown): string => {
  const n = (x as { name?: unknown } | null)?.name;
  return typeof n === 'string' ? n : '';
};

const madeOf = (x: unknown): NonNullable<Data['made']> => (x as { made?: Data['made'] } | null)?.made ?? [];

const countOf = (x: unknown): number | null => (x as { count?: number } | null)?.count ?? null;

const peopleOf = (me: string, all: unknown): People => {
  const rows = (Array.isArray(all) ? all : []) as { id: string; name: string; private?: boolean; hidden?: boolean }[];
  return { me, names: Object.fromEntries(rows.map((p) => [p.id, p.name])), closed: rows.filter((p) => p.private || p.hidden).map((p) => p.id) };
};

/** Home, read once for a screen: the chats and the project's name both look in it. */
const readHome = (ctx: SurfaceCtx, away: { away: boolean }): Promise<Home | null> => ctx.data.get('phone.home', away).catch(orNull) as Promise<Home | null>;

/** A project's own name, from the Home cards; "" for a chat with no project or a project Home does not show. */
async function projectTitle(ctx: SurfaceCtx, id: string, away: { away: boolean }, home?: Promise<Home | null>): Promise<string> {
  const h = await (home ?? readHome(ctx, away));
  return h?.cards.find((c) => c.id === id || c.projectId === id)?.n ?? '';
}

/** The project's name. Home shows no card for a project with nothing in it, so the project itself is asked before it is called missing. */
async function titleOf(ctx: SurfaceCtx, pid: string, list: Record<string, unknown>, away: { away: boolean }, home?: Promise<Home | null>): Promise<string> {
  // an agent is no project: its list is named from the people already read
  if (pid.startsWith('agt_')) return '';
  const card = await projectTitle(ctx, pid, away, home);
  if (card || pid === 'c') return card;
  const projectId = String(list['projectId'] ?? pid);
  // a goal with no project carries its own name: asking for a project by a goal's id is always refused
  if (projectId.startsWith('gol_')) return ((await ctx.data.get('phone.project', { id: projectId }).catch(orNull)) as ProjectState | null)?.n ?? '';
  return nameIn(await ctx.data.get('phone.record', { projectId }).catch(orNull));
}

/** A live Space answers a project's threads with its code for a name: show its title, and say so when there is no such project. */
function titled(t: Threads, title: string): Threads {
  if (t.project.n !== t.project.id) return t;
  if (title) return { ...t, project: { ...t.project, n: title } };
  const chat = t.project.id === 'c';
  const missing = !chat && !t.threads.length;
  return { ...t, project: { ...t.project, n: chat ? 'Chat' : 'Project' }, ...(missing ? { missing: true as const } : {}) };
}

/** Read what the screen in view needs, draw it, and keep it fresh. */
export async function loadScreen(v: string, env: Env): Promise<void> {
  const { D, u } = env;
  const ctx = env.ctx();
  const tokens = env.tokens();
  const watch = (q: string, input: unknown, on: (x: unknown) => void): void =>
    env.setOff(ctx.data.watch(q, input, (x) => {
      on(x);
      env.back?.();
    }));
  const away = { away: tokens.includes('away') };
  // the person and the space are the host's own reads; a surface on sample data has neither
  const sessionP = Promise.all(['session.me', 'session.space', 'session.principals'].map((q) => ctx.data.get(q).catch(() => null)));
  const who = async (): Promise<void> => {
    const [me, space, all] = await sessionP;
    D.me = nameIn(me);
    D.space = nameIn(space);
    D.people = peopleOf(String((me as { id?: unknown } | null)?.id ?? ''), all);
  };
  // the chats and the chat read their project, Home and the session together: a slow line is not made slower by waiting in turn
  if (v !== 'threads' && v !== 'thread') await who();
  if (v === 'threads') {
    const id = ctx.id ?? 'calls';
    const pid = id.split(':')[0] ?? '';
    const homeP = readHome(ctx, away);
    const fromP = chatsOf(ctx, id);
    // the list and its project's name are read together, while Home and the session may still be coming
    const listP = fromP.then((l) => l.list() as Promise<Threads>);
    const titleP = fromP.then((l) => titleOf(ctx, pid, l.input, away, homeP));
    // only who runs the project is told how many goals it has; anyone else is refused, and is offered nothing
    const offerFor = async (l: { input: Record<string, unknown> }): Promise<boolean> => {
      const of = { projectId: l.input['projectId'] };
      const [count, states] = await Promise.all([ctx.data.get('phone.goalCount', of).catch(orNull), ctx.data.get('phone.goalStates', of).catch(orNull)]);
      return offersGoal(count as number | null, states as { status: string }[] | null);
    };
    const goalsP = fromP.then((l) => (l.name === 'phone.projectThreads' && !l.goal ? offerFor(l) : false));
    const [list, title, t0, offered] = await Promise.all([fromP, titleP, listP, goalsP, who()]);
    let goals = offered;
    let read = t0;
    const shown = (x: Threads): Threads => (x.agent ? { ...x, project: { ...x.project, n: nameOf(x.agent, D.people) } } : { ...titled(x, title), ...(list.goal ? { goal: list.goal } : {}), ...(goals ? { addGoal: String(list.input['projectId']) } : {}) });
    const t = shown(t0);
    D.threads = t;
    if (t.straightTo && !u.straightDone && !tokens.includes('list')) {
      u.straightDone = true;
      ctx.onOpen({ kind: 'thread', id: `${t.project.id}:${t.straightTo}` });
    }
    // somebody taken off the project gets an empty list, not a refusal. A project open to the whole company still reads for them, so its main chat is asked too
    const lost = async (): Promise<void> => {
      if (list.name !== 'phone.projectThreads' || D.threads?.threads.length || D.threads?.missing) return;
      try {
        const record = (await ctx.data.get('phone.record', { projectId: list.input['projectId'] })) as { channelId?: string } | null;
        if (record?.channelId) await ctx.data.get('phone.channel', { channelId: record.channelId });
      } catch (e) {
        if (refusesMe(e) && env.ctx().id === id) env.shut(SHUT_PROJECT);
      }
    };
    watch(list.name, list.input, (x) => {
      read = x as Threads;
      D.threads = shown(read);
      env.render();
      void lost();
    });
    void lost();
    // a project that has a goal is drawn first and asked after: the goal may be over, and then another is offered
    if (list.name === 'phone.projectThreads' && list.goal)
      void offerFor(list).then((yes) => {
        if (!yes || env.ctx().id !== id) return;
        goals = true;
        D.threads = shown(read);
        env.render();
      });
  } else if (v === 'thread') {
    const id = ctx.id ?? 'calls:v3';
    // the messages alone do not say what the chat or its project is called
    const [pid = '', tid = ''] = id.split(':');
    const homeP = readHome(ctx, away);
    const threadP = ctx.data.get('phone.thread', { id }) as Promise<Thread>;
    const fromP = chatsOf(ctx, pid === 'c' ? `c:${tid}` : pid);
    // the chat, its list and its name are read together, while Home and the session may still be coming
    const listP = fromP.then((f) => f.list().catch(orNull) as Promise<Threads | null>);
    const titleP = fromP.then((f) => titleOf(ctx, pid, f.input, away, homeP));
    // coming from the list, its row is already here: the chat draws without waiting for the list to be read again
    const cached = D.threads?.project.id === pid ? D.threads.threads.find((r) => r.id === tid) : undefined;
    const [from, title, raw] = await Promise.all([fromP, titleP, threadP, who()]);
    const list = cached ? D.threads : ((await listP) as Threads | null);
    const row = list?.threads.find((r) => r.id === tid);
    /* shown: what the screen calls this chat now, which a rename has changed since the list was read */
    const name = (x: Thread, shown?: string): Thread => {
      if (x.thread.n && x.project.n !== x.project.id) return x;
      const project = x.project.n === x.project.id ? title || (pid === 'c' ? '' : 'Project') : x.project.n;
      // a chat whose row is not read yet still says its project, never the generic Chat
      const named = x.thread.n || shown || row?.n || (pid !== 'c' && project !== 'Project' ? project : '');
      return { ...x, project: { ...x.project, n: project }, thread: { ...x.thread, n: named, who: x.thread.who.length ? x.thread.who : (row?.who ?? []), ...(row?.people ? { people: row.people } : {}) } };
    };
    /** The whole old chat of an imported conversation, so a word found anywhere in it has its message to open. */
    let oldFull: { key: string; messages: OldArchiveMessage[] } | null = null;
    const askedOld = new Set<string>();
    const applyOld = async (t: Thread): Promise<Thread> => {
      const source = t.thread.oldChat;
      if (!source || !t.messages.some((m) => m.k === 'old' && m.by === D.people.me)) return t;
      const key = t.thread.id + ':' + source;
      if (!oldFull || oldFull.key !== key) {
        if (askedOld.has(key)) return t;
        askedOld.add(key);
        const got = (await ctx.data.get('phone.old_full', { conversationId: source }).catch(() => null)) as { messages?: OldArchiveMessage[] } | null;
        if (env.ctx().id !== id) return t;
        if (!got?.messages?.length) {
          askedOld.delete(key);
          return t;
        }
        oldFull = { key, messages: got.messages };
      }
      const full = oldFull.messages;
      return { ...t, messages: t.messages.map((m) => (m.k === 'old' && m.by === D.people.me ? { ...m, old: oldWordsFromMessages(full, m.old.next) } : m)) };
    };
    D.thread = await applyOld(name(raw));
    // the chat is on screen: say so, and open what an agent opens "here" from now on (as the computer's chat does)
    // only a host with a clock can keep saying it, and one said once would soon be wrong
    if (ctx.later) env.setOff(keepViewing(() => ctx.data.act('room.viewing', { thread: tid }).catch((e: unknown) => {
      ifShut(e, () => ctx.data.get('phone.thread', { id }), () => {
        if (env.ctx().id === id) env.shut();
      });
    }), (ms, fn) => ctx.later(ms, fn)));
    const opened = createOpened(() => ctx.now(), (t) => (t.close ? false : ctx.onOpen(t)), (thread, opened) => void ctx.data.act('room.viewing', { thread, opened }).catch(() => null)); // standard-ok: unsaid, the agent says it is not open
    const seen = keepSeen(ctx.data, tid);
    const openNew = (t: Thread): void => (seen(t.messages), opened({ thread: { id: tid }, messages: t.messages }, D.people.me));
    openNew(D.thread);
    const goals = new Set<string>();
    const follow = async (t: Thread): Promise<void> => {
      const fresh = goalsIn(pid, t.messages).filter((g) => !goals.has(g));
      for (const g of fresh) {
        goals.add(g);
        let seen: PauseState | null | undefined;
        watch('phone.pause', { project: g }, (x) => {
          if (env.ctx().id !== id || !D.thread) return;
          const p = x as PauseState | null;
          const first = seen === undefined;
          seen = p;
          // a chat drawn from its own list of drafts keeps them until a pause read changes them: an empty first read does not erase it
          if (first && p === null && g in (D.thread.drafts ?? {})) return;
          D.thread = { ...D.thread, drafts: noteDraft(D.thread.drafts ?? {}, g, p), ...(g === pid ? { paused: p?.paused === true } : {}) };
          env.render();
        });
      }
      if (!fresh.length) return;
      const drafts = await readDrafts(ctx.data, 'phone.pause', fresh);
      if (env.ctx().id === id && D.thread) D.thread = { ...D.thread, drafts: { ...D.thread.drafts, ...drafts } };
    };
    // the pause line above the box is read alongside the first draw: a slow line does not hold the chat back for it
    void follow(D.thread).then(() => {
      if (env.ctx().id === id) env.render();
    });
    // not read: no line, and the next look at the chat asks again
    const lineFor = async (t: Thread): Promise<void> => {
      const found = await findAbsent(ctx.data, D.people.me, (k) => k.startsWith('agt_'), tid, t.messages).catch(() => null);
      if (env.ctx().id !== id || !D.thread || JSON.stringify(found) === JSON.stringify(D.thread.absent ?? null)) return;
      D.thread = { ...D.thread, absent: found };
      env.render();
    };
    void lineFor(D.thread);
    // an empty project chat with no lead of its own says who will answer (./answers.ts)
    if (from.name === 'phone.projectThreads' && !D.thread.messages.length && !D.thread.thread.lead)
      void whoAnswers(ctx.data, String(from.input['projectId'] ?? ''), D.thread.thread.who).then((who) => {
        if (env.ctx().id !== id || !D.thread) return;
        D.thread = { ...D.thread, ...who };
        env.render();
      });
    // what the replies saved to memory, read beside the chat; the marks stay while the chat is read again
    const kept = (D.thread.kept ??= {});
    const marksFor = (t: Thread): Promise<void> => fillKept(ctx.data, kept, tid, t.messages).then((more) => {
      if (more && env.ctx().id === id) env.render();
    });
    void marksFor(D.thread);
    // whose chat this is, read beside the chat so it is not held back; not read, the bar stays as it was
    let of: Thread['of'];
    const agent = pid === 'c' ? agentOf(D.thread.thread.who, D.people.me) : '';
    if (agent) void ofChat(ctx.data, tid, agent, offsetMinAt(ctx.now(), deviceZone())).then((found) => {
      if (env.ctx().id !== id || !D.thread || !found) return;
      of = found;
      D.thread = { ...D.thread, of };
      env.render();
    }, () => {});
    watch(from.name, from.input, followName(D, tid, row?.n, env.render));
    // what needs the person, for the line under the chat's name
    void ctx.data.get('phone.asks', {}).then((x) => { D.asks = x as Asks; env.render(); }, () => {});
    watch('phone.asks', {}, (x) => {
      D.asks = x as Asks;
      env.render();
    });
    watch('phone.thread', { id }, (x) => {
      if (isShut(x)) return env.shut();
      const t = keepNames(name(x as Thread, D.thread?.thread.n), D.thread);
      const base = { ...t, ...(D.thread?.absent ? { absent: D.thread.absent } : {}), ...(of ? { of } : {}) };
      D.thread = base;
      env.render();
      void applyOld(base).then((full) => {
        if (env.ctx().id !== id || !D.thread || D.thread.thread.id !== full.thread.id) return;
        if (full !== base) {
          D.thread = { ...D.thread, messages: full.messages };
          env.render();
        }
        openNew(full);
        void follow(full).then(env.render);
        void lineFor(full);
        void marksFor(full);
      });
    });
  } else if (v === 'spent') {
    const id = ctx.id ?? 'calls';
    D.spent = (await ctx.data.get('phone.spent', { id })) as Spent;
    watch('phone.spent', { id }, (x) => {
      D.spent = x as Spent;
      env.render();
    });
  } else if (v === 'project') {
    const id = ctx.id ?? 'calls';
    for (const t of tokens) {
      if (t.startsWith('tab=')) u.project.tab = t.slice(4) as ProjectUi['tab'];
      if (t.startsWith('piece=')) u.project.piece = t.slice(6);
    }
    [D.project, D.plan, D.board] = (await Promise.all([ctx.data.get('phone.project', { id }), ctx.data.get('phone.plan', { id }), ctx.data.get('phone.board', { id })])) as [ProjectState, Piece[], Board3];
    watch('phone.project', { id }, (x) => {
      D.project = x as ProjectState;
      env.render();
    });
    env.setOff(ctx.data.watch('phone.plan', { id }, (x) => {
      D.plan = x as Piece[];
      env.render();
    }));
    env.setOff(ctx.data.watch('phone.board', { id }, (x) => {
      D.board = x as Board3;
      env.render();
    }));
  } else if (v === 'usage') {
    D.usage = (await ctx.data.get('phone.usage', {})) as Usage;
    watch('phone.usage', {}, (x) => {
      D.usage = x as Usage;
      env.render();
    });
  } else if (v === 'door') {
    u.door.id = u.door.id || ctx.id || 'out';
    for (const t of tokens) if (t.startsWith('door=')) u.door.id = t.slice(5);
    D.door = (await ctx.data.get('phone.door', { id: u.door.id })) as Door;
  } else if (v === 'huddle') {
    const id = ctx.id ?? 'calls';
    if (tokens.includes('agenda')) u.huddle.agenda = true;
    D.huddle = (await ctx.data.get('phone.huddle', { id })) as Huddle;
    watch('phone.huddle', { id }, (x) => {
      D.huddle = x as Huddle;
      env.render();
    });
  } else if (v === 'ring') {
    D.ring = (await ctx.data.get('phone.ring', { id: ctx.id ?? 'calls' })) as Ring;
  } else if (v === 'skills') {
    for (const t of tokens) {
      if (t.startsWith('ktab=')) u.skills.tab = t.slice(5) as SkillsUi['tab'];
      if (t.startsWith('item=')) u.skills.item = t.slice(5);
    }
    if (ctx.id) u.skills.item = ctx.id;
    D.knows = (await ctx.data.get('phone.knows', {})) as Knows;
    watch('phone.knows', {}, (x) => {
      D.knows = x as Knows;
      env.render();
    });
  } else if (v === 'running') {
    const state = tokens.filter((t) => ['limit', 'slept', 'cause', 'broke'].includes(t));
    D.running = (await ctx.data.get('run.board', { state })) as RunBoard;
    watch('run.board', {}, (x) => {
      D.running = x as RunBoard;
      env.render();
    });
  } else if (v === 'find') {
    for (const t of tokens) if (t.startsWith('find=')) u.q = t.slice(5);
    const only = ctx.id === 'chats' || tokens.includes('chats');
    D.chats = await readChats(ctx.data, only);
    D.find = await findPage(ctx.data, D.chats, u.q, only, ctx.now());
    // an answer that comes while Chats is open is marked there
    if (only) watch('phone.chats', {}, (x) => {
      D.chats = { ...D.chats, rows: (x ?? []) as Chats['rows'] };
      void findPage(ctx.data, D.chats, u.q, only, ctx.now()).then((r) => {
        D.find = r;
        env.render();
      });
    });
  } else if (v === 'mail') {
    if (ctx.id === 'texts' || tokens.includes('texts')) u.mail.channel = 'texts';
    const channel = u.mail.channel;
    const m = (await ctx.data.get(channel === 'texts' ? 'phone.texts' : 'phone.mail', {})) as Mail;
    if (u.mail.channel !== channel) return; // the other tab was pressed since, and reads its own
    D.mail = m;
    if (tokens.includes('open')) u.mail.open = m.needs[0]?.id ?? '';
    watch(u.mail.channel === 'texts' ? 'phone.texts' : 'phone.mail', {}, (x) => {
      D.mail = x as Mail;
      env.render();
    });
  } else if (v === 'settings') {
    D.settings = (await ctx.data.get('phone.settings', {})) as Settings;
    for (const t of tokens) {
      if (t.startsWith('set=')) u.settings.part = t.slice(4);
      if (t.startsWith('sub=')) u.settings.sub = t.slice(4);
      if (t.startsWith('choice=')) u.settings.choice = t.slice(7);
    }
    watch('phone.settings', {}, (x) => {
      D.settings = x as Settings;
      env.render();
    });
  } else if (v === 'account') {
    u.goSheet = ctx.id === 'go';
    await loadHome(ctx, away, D, env);
    // on a real Space the list is the device's own (session.spaces); the sample brings its own
    const saved = (await ctx.data.get('session.spaces', {}).catch(() => null)) as Array<{ id: string; name: string; active: boolean; signIn?: boolean }> | null;
    const withSaved = (a: Account): Account => (saved?.length ? { ...a, spaces: saved.map((s) => ({ id: s.id, n: s.name, current: s.active, here: !s.active, ...(s.signIn ? { signIn: true } : {}) })) } : a);
    D.account = withSaved((await ctx.data.get('phone.account', {})) as Account);
    watch('phone.account', {}, (x) => {
      D.account = withSaved(x as Account);
      void loadHome(ctx, away, D, env);
    });
  } else if (v === 'ask') {
    const [asks, home] = await Promise.all([ctx.data.get('phone.asks', {}), ctx.data.get('phone.home', away).catch(() => null)]);
    D.asks = whoAsks(asks as Asks, D.people, home as Home | null);
    D.starts = await readStarts(ctx.data, home as Home | null);
    // coming to the page again picks the question afresh; what was written for each one is kept
    u.ask.id = ctx.id ?? '';
    u.ask.say = false;
    watch('phone.asks', {}, (x) => {
      D.asks = whoAsks(x as Asks, D.people, home as Home | null);
      env.render();
    });
  } else if (v === 'lock') {
    D.lock = (await ctx.data.get('phone.lock', away)) as Lock;
    watch('phone.lock', away, (x) => {
      D.lock = x as Lock;
      env.render();
    });
  } else {
    await loadHome(ctx, away, D, env);
    watch('phone.home', away, (x) => {
      D.home = x as Home;
      env.render();
      void readStarts(ctx.data, D.home).then((s) => {
        D.starts = s;
        env.render();
      });
    });
    watch('phone.asks', {}, (x) => {
      D.asks = x as Asks;
      env.render();
    });
    watch('phone.license', {}, (x) => {
      D.license = x as LicenseLine | null;
      env.render();
    });
    watch('phone.away', away, (x) => {
      D.away = x as Away;
      env.render();
    });
    watch('phone.hello', {}, (x) => {
      D.hello = (x as Home['hello'] | null) ?? undefined;
      env.render();
    });
    watch('phone.gone', {}, (x) => {
      D.gone = x as Data['gone'];
      env.render();
    });
    watch('phone.aside', {}, (x) => {
      D.aside = x as Data['aside'];
      env.render();
    });
    watch('phone.made', {}, (x) => {
      D.made = madeOf(x);
      env.render();
    });
    watch('phone.unread', {}, (x) => {
      D.unread = countOf(x);
      env.render();
    });
    watch('phone.catchup', {}, (x) => {
      D.catchup = x as CatchUp | null;
      env.render();
    });
  }
  if (v === 'threads' || v === 'thread') {
    // right after a reload the names are not there yet: they are drawn when they come
    watch('session.principals', {}, (x) => {
      if (!Array.isArray(x)) return;
      D.people = peopleOf(D.people.me, x);
      env.render();
    });
    // reading the agents is what tells the faces they chose; Home has done it when the person came from there
    if (!D.made) void ctx.data.get('phone.made', {}).then((m) => {
      D.made = madeOf(m);
      env.render();
    }, () => undefined);
  }
}

/** Home is four answers: the cards, the waiting questions, whether the person is away, and the catch-up. The cards and questions are waited for (Home must not say nothing waits before it knows); the other two draw when they come, and a part that never comes is simply not there. */
async function loadHome(ctx: SurfaceCtx, away: { away: boolean }, D: Data, env: Env): Promise<void> {
  const [home, asks] = await Promise.all([ctx.data.get('phone.home', away), ctx.data.get('phone.asks', {})]);
  D.home = home as Home;
  D.asks = asks as Asks;
  D.starts = await readStarts(ctx.data, D.home);
  env.render();
  const [a, c, l, m, n, hi, g, as] = await Promise.allSettled([ctx.data.get('phone.away', away), ctx.data.get('phone.catchup', {}), ctx.data.get('phone.license', {}), ctx.data.get('phone.made', {}), ctx.data.get('phone.unread', {}), ctx.data.get('phone.hello', {}), ctx.data.get('phone.gone', {}), ctx.data.get('phone.aside', {})]);
  if (as.status === 'fulfilled') D.aside = as.value as Data['aside'];
  if (g.status === 'fulfilled') D.gone = g.value as Data['gone'];
  if (hi.status === 'fulfilled') D.hello = (hi.value as Home['hello'] | null) ?? undefined;
  if (n.status === 'fulfilled') D.unread = countOf(n.value);
  if (m.status === 'fulfilled') D.made = madeOf(m.value);
  if (l.status === 'fulfilled') D.license = l.value as LicenseLine | null;
  if (a.status === 'fulfilled') D.away = a.value as Away;
  if (c.status === 'fulfilled') D.catchup = c.value as CatchUp | null;
  env.render();
}
