// A project as its list of threads, and one thread. Pure functions of the data; every value from data goes through esc().
import { cosHtml } from '../room/cos-note.ts';
import type { ShortName } from '../shorter.ts';
import { HIDDEN_LINE, HIDING_OFF, MODEL_SAW, sentForLine } from '../room/sent-for.ts';
import { absentWords } from '../room/absent.ts';
import { ranLine } from '../room/ran.ts';
import type { Absent } from '../room/absent.ts';
import { repliesLine } from '../room/replies.ts';
import { DRAFT_LINE, draftStrip, startAllows } from '../start.ts';
import type { Drafts } from '../start.ts';
import { said, unsent } from '../outbox.ts';
import { WAITING_LINE } from '../send-why.ts';
import { whoName } from "../../../../lib/who.ts";
import { esc } from '../esc.ts';
import { emojiHtml, mdHtml } from '../md.ts';
import { onlyEmoji } from '../room/emoji.ts';
import { optionsIn } from '../options.ts';
import { composer, face, urgentWhy } from './home.ts';
import { namedIn } from '../../../../lib/route.ts';
import { COLOURS, faceKnown, recipe } from '../faces/shapes.ts';
import { colleagueOf, soleLead } from '../room/model.ts';
import { workedLine } from '../room/work.ts';
import { oldChat } from './old.ts';
import type { AskMessage, CardMessage } from '../room/card.ts';
import { moreFor, pinCard } from './pin.ts';
import { hintFor } from '../room/box-answer.ts';
import { I } from './icons.ts';
import { archivedFoot, backRow, swipeRow } from './archive.ts';
import type { Worked } from '../room/queries.ts';
import type { Kept } from '../room/kept-read.ts';
import type { Asks, Msg, Thread, ThreadRow, Threads } from './types.ts';

const E = esc;
const AG: Record<string, string> = { mira: 'Mira', sage: 'Sage', otto: 'Otto', rook: 'Rook' };
/** An agent's id, not a person's. */
export const isAgent = (k: string): boolean => !!AG[k] || k.startsWith('agt_');
const PPL: Record<string, string> = { jordan: 'You', priya: 'Priya', sam: 'Sam' };
/** Who the person is and what the Space calls everyone; empty on sample data. */
export interface People {
  me: string;
  names: Record<string, string>;
  /** Agents this person may not call: somebody else's own, or one kept from them. */
  closed?: string[];
}
const NOBODY: People = { me: '', names: {} };
/** A name for an id, never the id itself. */
export const nameOf = (k: string, p: People = NOBODY): string => {
  if (k && k === p.me) return 'You';
  return whoName(k, AG[k] ?? p.names[k] ?? PPL[k]);
};

/** A code for an agent or a person written inside a reply is read as their name. */
export const named = (p: People = NOBODY) => (target: string): string | null => (/^(agt|usr)_[A-Za-z0-9]+$/.test(target) ? nameOf(target, p) : null);

interface Faces {
  person?: (k: string, o: { size: number }) => string;
}
/** An agent has a face, a person a picture; with neither available the name's first letter stands in. */
export const who = (k: string, s: number, state = 'awake', people: People = NOBODY): string => {
  if (AG[k] || k.startsWith('agt_')) return face(k, s, state);
  const p = (globalThis as unknown as { VyFaces?: Faces }).VyFaces?.person;
  return p ? p(k, { size: s }) : `<span class="vf" data-size="${s}" style="--s:${s}px" aria-hidden="true">${E(nameOf(k, people).charAt(0))}</span>`;
};
/** A person's picture, from the shared faces piece; the first letter of the name until it is there. */
export const person = (k: string, s: number): string => who(k, s);
const stack = (ks: string[], s: number, p: People): string => `<span class="stk">${ks.map((k) => `<span class="stk-i">${who(k, s, 'awake', p)}</span>`).join('')}</span>`;

/** One row: a name in 600, one grey line, the question in amber only when it needs the person, when it moved at the right. */
const row2 = (o: { cls?: string; a: string; d?: string; lead?: string; n: string; l?: string; am?: string; r?: string; chev?: boolean; count?: boolean; dot?: boolean }): string =>
  `<button class="row2${o.cls ? ' ' + o.cls : ''}" data-a="${o.a}" ${o.d ?? ''}>${o.lead ? `<span class="r2l">${o.lead}</span>` : ''}<span class="r2t"><b>${E(o.n)}</b>${o.l ? `<span>${E(o.l)}</span>` : ''}${o.am ? `<em>${E(o.am)}</em>` : ''}</span>${o.r ? `<span class="r2r">${E(o.r)}</span>` : ''}${o.dot ? '<i class="fr-new" role="img" aria-label="New"></i>' : ''}${o.chev ? I.chev : ''}</button>`;

/** The bar at the top. The name is a button when there is something to press: a project's name opens its goal, a chat's name renames it. */
export const top = (title: string, small: string, right: string, press: { goal?: string; renames?: boolean; threads?: string; up?: { thread: string; n: string } } = {}): string => {
  const sub = small && small !== title ? small : '';
  // a chat in a project: the project's name stands over the chat's and opens the project; the chat is renamed from its menu
  const act = press.goal && sub ? ` cap-proj" data-a="goal" data-id="${E(press.goal)}" title="Open ${E(sub)}"` : press.goal ? ` cap-go" data-a="goal" data-id="${E(press.goal)}" title="Open the goal"` : press.renames ? ` cap-rename" data-a="retitle" title="Rename" aria-label="Rename ${E(title)}"` : '"';
  // an agent's own chat opens its threads; a thread goes back to that chat
  const agent = press.threads ? ` cap-go" data-a="room" data-id="${E(press.threads)}" title="Threads"` : press.up ? ` cap-go" data-a="thread" data-id="${E(press.up.thread)}" title="Back to ${E(press.up.n)}"` : '';
  const tag = agent || press.goal || press.renames ? 'button' : 'span';
  const over = press.goal && sub ? `<small><b>${E(sub)}</b>${I.chev}</small>` : sub ? `<small>${E(sub)}</small>` : '';
  const words = press.up ? `<small>${E(press.up.n)}</small>${I.chev}<span class="cap-t">${E(title)}</span>` : `${over}<span class="cap-t">${E(title)}</span>${(press.goal && !sub) || press.threads ? I.chev : ''}`;
  return `<div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><${tag} class="cap vg vg-cap${agent || act}>${words}</${tag}>${right}</div>`;
};

/** How the list stands on screen: which row is slid open, and whether it is folded or its archived rows are shown. */
export interface ListUi { swiped?: string; folded?: boolean; archived?: boolean }

export function viewThreads(t: Threads, doneOpen: boolean, asks: (row: ThreadRow) => string, p: People = NOBODY, draft = '', list: ListUi = {}): string {
  const open = t.threads.filter((x) => !x.archived);
  const count = open.filter((x) => x.st !== 'done').length;
  // folded, a thread that needs the person or has something unread still shows
  const shown = list.folded ? open.filter((x) => x.st === 'needsYou' || x.unread) : open;
  const need = shown.filter((x) => x.st === 'needsYou');
  const act = shown.filter((x) => x.st !== 'needsYou' && (x.st !== 'done' || list.folded));
  const done = list.folded ? [] : shown.filter((x) => x.st === 'done');
  const name = (x: ThreadRow): string => x.n || (colleagueOf(x.who, x.people, p.me) ? nameOf(colleagueOf(x.who, x.people, p.me), p) : 'Chat');
  const bare = (x: ThreadRow, away = false): string =>
    row2({ cls: 'th', a: 'thread', d: `data-id="${E(t.project.id + ':' + x.id)}"`, lead: stack(x.who.filter((k) => k !== 'jordan' && k !== p.me).slice(0, 3), 22, p), n: name(x), l: x.line, am: !away && x.st === 'needsYou' ? asks(x) : '', r: away ? '' : x.at, dot: !away && !!x.unread });
  const row = (x: ThreadRow): string => (x.main || x.fixed ? bare(x) : swipeRow(bare(x), x.id, name(x), list.swiped === x.id));
  const head = open.length ? `<h4 class="th-h"><button data-a="foldthreads" data-key="threads" aria-expanded="${!list.folded}">Threads${list.folded ? `, ${count}` : ''}</button></h4>` : '';
  const foot = archivedFoot(t.threads.filter((x) => x.archived).map((x) => backRow(bare(x, true), x.id, name(x))), !!list.archived);
  const dn = done.length
    ? `<button class="row2 th dn" data-a="done" aria-expanded="${doneOpen}"><span class="r2t"><b>Done</b></span><span class="r2r">${done.length}</span>${I.chev}</button>${doneOpen ? done.map(row).join('') : ''}`
    : '';
  const goal = t.addGoal && !t.missing ? row2({ cls: 'th', a: 'goal', d: `data-id="${E(t.addGoal)}"`, n: 'Add a goal', chev: true }) : '';
  return `<div class="sc"><div class="edge"></div><div class="at pg"><div class="tl3">${t.missing ? '<p class="wempty">This project was not found.</p>' : ''}${head}${need.map(row).join('')}${act.map(row).join('')}${dn}${goal}${foot}${t.agent && !t.threads.length ? '<p class="wempty">No threads yet.</p>' : ''}${t.more ? `<p class="wempty">Only the newest ${t.agent ? 'threads' : 'chats'} are listed here.</p>` : ''}</div></div>${top(t.project.n, '', t.missing ? '' : `<button class="rbtn vg vg-btn" data-a="newthread" data-id="${E(t.agent ?? t.project.id)}" aria-label="New thread" title="New thread">${I.plus}</button>`, t.missing || !t.goal ? {} : { goal: t.goal })}${t.missing || t.agent ? '' : `<div class="cm-dock">${composer('Message the team', draft)}</div>`}</div>`;
}

/** Start of a goal that is still a draft. */
export const startButton = (id: string): string => `<button class="hb-b on" data-a="goalstart" data-id="${E(id)}">Start</button>`;

/** Start with what it allows before it; nothing for who may not start it. */
const startLine = (words: string[] | null, id: string): string => (words ? `${words.length ? `<span class="go-al">${E(startAllows(words))}</span>` : ''}${startButton(id)}` : '');

/** "Clara isn't in this chat", with Add for who may. */
const absentLine = (a: Absent, p: People): string => `<div class="nt ab" role="status"><span>${E(absentWords(a.agents.map((k) => nameOf(k, p)), a.project !== undefined))}</span>${a.mayAdd ? '<button class="hb-b" data-a="addabsent">Add</button>' : ''}</div>`;

/** The files of a message: a picture is seen, anything else is its name and size. A press opens the file, as on a computer. */
const filesHtml = (files: { name: string; meta: string; id?: string; src?: string }[] | undefined): string =>
  (files ?? []).map((f) => {
    const seen = f.src ? `<img class="ms-pic" src="${E(f.src)}" alt="${E(f.name)}">` : '';
    const named = `<b>${E(f.name)}</b><span>${E(f.meta)}</span>`;
    if (!f.id) return seen || `<div class="ms-file">${named}</div>`;
    const press = `data-a="msgfile" data-id="${E(f.id)}" title="${E(f.name)}"`;
    return seen ? `<button class="ms-open" ${press}>${seen}</button>` : `<button class="ms-file" ${press}>${named}</button>`;
  }).join('');

/** The messages of this chat that have a card of the room's own to draw into their place. */
export const cardsOf = (messages: Msg[]): CardMessage[] => messages.flatMap((m): CardMessage[] => (m.k === 'ask' ? [m.ask] : m.k === 'job' ? [m.job] : m.k === 'brief' ? [m.brief] : []));

/** "Worked 41 sec" over a finished answer, which opens to its steps. A phone has no pointing at a message, so it is always there. */
function workedHtml(w: Worked, key: string, open: Record<string, boolean>): string {
  const on = !!open[key];
  const steps = on ? `<ul class="steps">${w.steps.map((s) => `<li${s.failed ? ' class="failed"' : ''}>${s.ref ? `<button type="button" class="step-open" data-act="open-ref" data-id="${E(s.ref)}" data-title="${E(s.title)}"><span>${E(s.title)}</span><small>${E(s.did)}</small></button>` : `<span>${E(s.title)}</span><small>${E(s.did)}</small>`}</li>`).join('')}</ul>` : '';
  return `<div class="work"><button class="workl" data-a="more" data-key="${E(key)}" aria-expanded="${on}">${E(workedLine(w))}</button>${steps}</div>`;
}
/** The small mark after the time of your own message: two ticks once it is here, blue once somebody has said something after it. */
const ticks = (at: 'Received' | 'Read'): string => `<span class="rm-ticks ${at.toLowerCase()}" role="img" aria-label="${at}">${I.ticks}</span>`;

/** What a message saved to memory, once it is opened: each thing with its Undo (the computer: ../room/kept.ts). */
const keptList = (kept: Kept, id: string, open: Record<string, boolean>): string =>
  !open['k' + id] || !kept[id]?.length ? '' : `<ul class="kp-l" aria-label="Saved to memory">${kept[id].map((f) => `<li${f.gone ? ' class="gone"' : ''}><span>${E(f.text)}</span>${f.gone ? '<small role="status">Removed</small>' : `<button data-a="unkeep" data-id="${E(f.id)}">Undo</button>`}</li>`).join('')}</ul>`;
const keptMark = (kept: Kept, id: string, open: Record<string, boolean>): string =>
  kept[id]?.length ? `<button class="kp${open['k' + id] ? ' on' : ''}" data-a="more" data-key="k${E(id)}" aria-expanded="${!!open['k' + id]}" aria-label="Saved to memory">${I.kept}</button>` : '';

function message(m: Msg, open: Record<string, boolean>, i: number, p: People, drafts: Drafts, absent?: Absent | null, choose = false, read = false, kept: Kept = {}): string {
  switch (m.k) {
    case 'day':
      return `<div class="dy">${E(m.t)}</div>`;
    case 'fresh':
      return `<div class="fr-gap" data-fr="${E(m.id ?? String(i))}"></div>`;
    case 'since':
      return `<div class="sn-l"><span>${E(m.t)}</span></div>`;
    case 'job':
      return `<div data-askcard="${E(m.job.id)}"></div>`;
    case 'brief':
      return `<div data-askcard="${E(m.brief.id)}"></div>`;
    case 'ask':
      return m.ask.answered ? `<div class="nt">${E(m.ask.question + ' ' + (m.ask.answered === 'yes' ? m.ask.yes : m.ask.no))}</div>` : `<div data-askcard="${E(m.ask.id)}"></div>`;
    case 'note':
      if (m.noted && m.id) return `<div class="kp-n"><button class="nt" data-a="more" data-key="k${E(m.id)}" aria-expanded="${!!open['k' + m.id]}">${I.kept}Saved to memory</button>${keptList(kept, m.id, open)}</div>`;
      if (m.ran) return `<div class="nt ab"><span>${E(ranLine(nameOf(m.ran.by, p), m.t, m.ran.state))}</span>${m.ran.state === 'on' ? `<button class="hb-b" data-a="ask-again" data-id="${E(m.ran.rule)}">Ask me again</button>` : ''}</div>`;
      if (m.wait) return `<div class="nt ab"><span>${E(m.t)}</span><button class="hb-b" data-a="wait" data-key="${E(m.wait.key)}">${E(m.wait.label)}</button></div>`;
      if (m.open) return `<button class="nt" data-a="note-open" data-id="${E(m.id ?? '')}">${E(m.t)}</button>`;
      return m.to ? `<button class="nt" data-a="thread-note" data-id="${E(m.to)}">${E(m.t)}</button>` : `<div class="nt">${E(m.t)}</div>`;
    case 'fail':
      // the try asked for here is on its way; a try that fails too brings a new turn, so its own card says why
      if (m.turn && open['r' + m.turn]) return `<div class="fl" role="status"><span class="fl-t">Trying again</span></div>`;
      return `<div class="fl" role="alert"><span class="fl-t">${E(m.t)}${m.why ? ` <span class="fl-w">${E(m.why)}</span>` : ''}</span>${m.ai ? '<button class="hb-b" data-a="acct-go" data-to="ai">AI accounts</button>' : ''}${m.signIn ? `<button class="hb-b" data-a="acct-go" data-to="ai">${E(m.signIn)}</button>` : ''}${(m.ways ?? []).map((w) => `<button class="hb-b" data-a="way" data-key="${E(w.key)}" data-turn="${E(w.turn)}"${w.steps ? ` data-steps="${E(w.steps)}"` : ''}>${E(w.label)}</button>`).join('')}${m.fix && m.fix === p.me ? '<button class="hb-b" data-a="settings">Enter the code</button>' : ''}${m.turn ? `<button class="hb-b" data-a="retry" data-turn="${E(m.turn)}">Try again</button>` : ''}${m.ask ? `<button class="hb-b" data-a="askowner" data-person="${E(m.ask)}">Ask ${E((m.askName ?? '').split(' ')[0] || 'the owner')}</button>` : ''}</div>`;
    case 'settled': {
      const on = !!open['n' + i];
      const has = m.body.length > 0;
      return `<div class="se${has ? ' has' : ''}${on ? ' on' : ''}"><button class="se-h" data-a="${has ? 'more' : 'none'}" data-key="n${i}" aria-expanded="${on}"><span class="se-i">${who(m.by, 18, 'awake', p)}</span><span class="se-t">${E(m.t)}</span><span class="se-m">${E(m.m)}</span>${has ? I.chev : ''}</button>${on && has ? `<div class="se-b">${m.body.map((t) => `<p>${E(t)}</p>`).join('')}</div>` : ''}</div>`;
    }
    case 'old':
      // as on a computer: to everyone else it is what this person wrote, under their name
      return p.me && m.by === p.me ? oldChat(m.id, m.old, !!open[m.id]) : message({ k: 'm', by: m.by, at: '', t: m.t }, open, i, p, drafts);
    case 'pass':
      return `<div class="ps">${who(m.from, 18, 'awake', p)}<span>${E(nameOf(m.from, p))} passed this to</span>${who(m.to, 18, 'awake', p)}<span><b>${E(nameOf(m.to, p))}</b>, ${E(m.why)}</span></div>`;
    case 'subs':
      return `<div class="ps sb">${who(m.by, 18, 'awake', p)}<span>${E(nameOf(m.by, p))} started ${m.n} subagents ${E(m.t)}</span><span class="sbd">${'<i></i>'.repeat(m.n)}</span>${m.m ? `<span class="tm">${E(m.m)}</span>` : ''}</div>`;
    case 'm': {
      const under = m.replies ? `<button class="ms-re${m.replies.waits ? ' ask' : ''}" data-a="thread-note" data-id="${E(m.replies.thread)}">${E(repliesLine(m.replies, m.replies.by.map((k) => (k === p.me ? 'you' : nameOf(k, p)))))}</button>` : '';
      const mk = m.id ? ` data-mk="${E(m.id)}"` : '';
      if (m.by === 'jordan' || (p.me && m.by === p.me)) return `<div class="ms me"${mk}>${filesHtml(m.files)}${m.t ? saidHtml(m.t) : ''}${m.passwordHidden ? (m.modelSaw ? `<details class="ms-hid"><summary>${HIDDEN_LINE}</summary><div>${MODEL_SAW} ${E(m.modelSaw)}</div></details>` : `<div class="ms-m">${HIDDEN_LINE}</div>`) : ''}<div class="ms-m">${E(m.at)}${ticks(read ? 'Read' : 'Received')}</div>${under}</div>${absent && absent.message === m.id ? absentLine(absent, p) : ''}`;
      return `<div class="ms" data-k="${E(m.by)}"${mk}><div class="ms-m"><button class="ms-who" data-a="whois" data-id="${E(m.by)}">${who(m.by, 22, 'awake', p)}<b>${E(nameOf(m.by, p))}</b></button>${keptMark(kept, m.id ?? '', open)}<span>${E(m.at)}</span>${m.sentFor ? `<span>${E(sentForLine(m.sentFor, p.me, (k) => nameOf(k, p)))}</span>` : ''}</div>${keptList(kept, m.id ?? '', open)}${m.work ? workedHtml(m.work, 'w' + (m.id ?? i), open) : ''}<div class="ms-t md${onlyEmoji(m.t) ? ' big' : ''}">${m.cos ? `<p>${E(m.t)}</p>` : mdHtml(m.t, { emoji: true, name: named(p), open: true, choose })}</div>${filesHtml(m.files)}${m.cos ? cosHtml(m.cos, open) : ''}${m.goal ? `<div class="ms-go">${startLine(drafts[m.goal] || null, m.goal)}<button class="hb-b" data-a="goal" data-id="${E(m.goal)}">Open goal</button></div>` : ''}${under}</div>`;
    }
  }
}

/** What this person said, in its bubble; only emoji come large, without one. */
export const saidHtml = (text: string): string => `<div class="ms-t${onlyEmoji(text) ? ' big' : ''}">${emojiHtml(text)}</div>`;

/** The messages, and after them the words still on their way. Below the latest fresh start is the new talk; what stands above it is faded, each older talk under the name it went by. */
function talk(all: string[], messages: Thread['messages'], going: string): string {
  const parts: string[] = [];
  let cut = -1;
  let from = 0;
  messages.forEach((m, i) => {
    if (m.k !== 'fresh') return void parts.push(all[i]!);
    if (m.name) parts.splice(from, 0, `<div class="fr-name">${E(m.name)}</div>`);
    cut = parts.length;
    parts.push(all[i]!);
    from = parts.length;
  });
  return cut < 0 ? parts.join('') + going : `<div class="fr-old">${parts.slice(0, cut).join('')}</div>${parts[cut]}<div class="fr-now">${parts.slice(cut + 1).join('')}${going}</div>`;
}

/** A chat with not one word in it says who gets the first one, where that is certain, so nobody writes into the dark (the computer: ../room/empty.ts). */
function untouched(t: Thread, p: People, still: boolean): string {
  if (still) return '<p class="wempty">No messages yet.</p>';
  const to = colleagueOf(t.thread.who, t.thread.people, p.me);
  const agents = t.thread.who.filter((k) => k.startsWith('agt_'));
  const only = t.project.id === 'c' && agents.length === 1 ? nameOf(agents[0]!, p) : '';
  // in a project only its lead answers unasked: an agent that just listens may be a colleague's own
  const leads = t.thread.lead || t.comes;
  const lead = t.project.id !== 'c' && leads && !p.closed?.includes(leads) ? nameOf(leads, p) : '';
  const named = only || lead;
  const line = to ? `${nameOf(to, p).split(' ')[0]} gets your message. ` : named && named !== 'An agent' ? `${named} will answer. ` : !t.thread.lead && t.mine ? `${t.mine.name}, your own agent, will answer. ` : '';
  const start = !to && !t.thread.lead && t.mine === null ? 'Write @ and a name to ask someone.' : 'Start with the box below.';
  return `<p class="wempty">${E(line)}No messages yet. ${start}</p>`;
}

const cut = (text: string, at: number): string => (text.length > at ? text.slice(0, at - 1).trimEnd() + '\u2026' : text);

/** A name as the box says it: a person by their first name, an agent whole, and only a very long one is cut (../room/composer.ts). */
const sayName = (id: string, p: People): string => {
  const n = nameOf(id, p);
  return cut(isAgent(id) || /^an? /i.test(n) ? n : (n.split(' ')[0] ?? 'Someone'), 30);
};

/** The card the box answers: the one plan or open question waiting in a private chat with one agent (../room/box-answer.ts). */
export function boxFor(t: Thread, me: string, away: ReadonlySet<string> = new Set()): { ask: AskMessage; hint: string } | null {
  if (t.project.id !== 'c' || (t.thread.people ?? []).some((x) => x !== me)) return null;
  const [ask, ...more] = t.messages.flatMap((m) => (m.k === 'ask' && !m.ask.answered && !away.has(m.ask.id) ? [m.ask] : []));
  const hint = ask && !more.length ? hintFor(ask) : null;
  return ask && hint ? { ask, hint } : null;
}

/** Who answers when nobody is named: the one written to, else the lead, else the one agent here. */
function answers(t: Thread, to: string, p: People): string {
  const open = t.thread.who.filter((k) => isAgent(k) && !p.closed?.includes(k));
  const lead = t.thread.lead && !p.closed?.includes(t.thread.lead) ? t.thread.lead : '';
  return to || lead || (open.length === 1 ? open[0] ?? '' : '');
}

/** The face in the box says who answers what is in it: an agent named in the words, else who answers anyway. A press opens the list of names. */
export function boxFace(t: Thread, draft: string, p: People = NOBODY): string {
  const named = t.thread.who.find((k) => isAgent(k) && !p.closed?.includes(k) && namedIn(draft, sayName(k, p)));
  const k = named ?? answers(t, colleagueOf(t.thread.who, t.thread.people, p.me), p);
  if (!isAgent(k)) return '';
  const label = `Who answers: ${nameOf(k, p)}`;
  return `<button class="cm-f" data-a="tag" data-k="${E(k)}" aria-label="${E(label)}" title="${E(label)}">${who(k, 30, 'awake', p)}</button>`;
}

/** The hint in the box. Shorter than the computer's: a phone shows one line. */
function placeholderFor(t: Thread, to: string, p: People): string {
  if (t.project.id !== 'c') return 'Message the team';
  const who = answers(t, to, p);
  if (!who) return 'Message the team';
  // one line of a phone's box holds about this many letters: a longer hint is cut mid-sentence, so say less
  const words = 'Message ' + sayName(who, p);
  return words.length <= 18 ? words : 'Message';
}

function needLine(t: Thread, asks: Asks | null): string {
  const tot = asks?.asks.length ?? 0;
  const mine = asks?.asks.filter((x) => x.job === t.project.id) ?? [];
  const here = mine.length;
  if (!tot || (!here && !t.thread.main)) return '';
  const words = !here ? `${tot} need you in other projects` : here === tot ? `${tot} ${tot === 1 ? 'needs' : 'need'} you` : `${here} ${here === 1 ? 'needs' : 'need'} you here, ${tot} in all`;
  return `<button class="need-l" ${here ? `data-a="ask" data-id="${E(mine[0]!.id)}" data-job="${E(t.project.id)}"` : 'data-a="asks"'}>${words}</button>`;
}

export function viewThread(t: Thread, open: Record<string, boolean>, draft: string, p: People = NOBODY, renames = false, short: ShortName | null = null, away?: ReadonlySet<string>, chrome = '', under = '', asks: Asks | null = null, state: { id?: string | undefined; hold?: boolean | undefined; err?: string | undefined } = {}): string {
  // the agent is at work again under its newest failure (after a reload, or a long try): that card says so, as the computer's does
  const last = t.messages.at(-1);
  const shown = last?.k === 'fail' && last.turn && last.by && open['atwork:' + last.by] ? { ...open, ['r' + last.turn]: true } : open;
  const to = colleagueOf(t.thread.who, t.thread.people, p.me);
  const box = boxFor(t, p.me, away)?.hint ?? placeholderFor(t, to, p);
  // the request this chat was opened with; one already answered is no longer in the list of what waits
  const mineAsks = asks?.asks.filter((x) => x.job === t.project.id) ?? [];
  const own = t.ask && (!asks || asks.asks.some((x) => x.id === t.ask!.id)) ? t.ask : undefined;
  // words this person wrote that the server does not have yet
  const going = unsent(t.thread.id, p.me)
    .filter((e) => said({ messages: t.messages.map((m) => (m.k === 'm' ? { k: m.k, by: m.by, text: m.t } : m)) }, p.me, e.text) <= (e.had ?? 0))
    .map((e) => `<div class="ms me" data-mk="unsent-${E(e.key)}">${saidHtml(e.text)}<div class="ms-m" role="status">${e.offline ? WAITING_LINE : 'Sending\u2026'}</div></div>`)
    .join('');
  // waiting requests stand above the writing box, one at a time (../room/card.ts)
  // one that was put away waits for nobody: its quiet line stands in the chat where it was asked, not over it
  const stands = (m: Thread['messages'][number]): boolean => m.k === 'ask' && !m.ask.answered && !away?.has(m.ask.id);
  const waiting = t.messages.flatMap((m) => (m.k === 'ask' && stands(m) ? [m.ask.id] : []));
  const pick = optionsIn(t.messages, going !== '');
  // a real chat names no request of its own: in the project's main chat, one that is not a message there stands above the box
  const loose = !own && t.thread.main && !waiting.length ? mineAsks.find((x) => !away?.has(x.id) && !t.messages.some((m) => m.k === 'ask' && m.ask.id === x.id)) : undefined;
  const a = own ?? loose;
  const pinned = a ? pinCard(a, asks?.asks.find((x) => x.id === a.id), t.project.id, mineAsks.filter((x) => x.id !== a.id).length, state.id === a.id ? state : { hold: state.hold }) : '';
  const d = a ? null : draftStrip(t.project.id, t.drafts ?? {}, t.messages);
  // a line that also says what Start allows can be long: it stands in the chat, so it covers no message
  const long = !!d && !!d.start && d.start.length > 0;
  const line = d ? `<div class="gdl${long ? ' in' : ''}" role="status"><span>${DRAFT_LINE}${d.start && long ? ` ${E(startAllows(d.start))}` : ''}</span>${d.start ? startButton(d.id) : ''}</div>` : '';
  // what stands above somebody else's words was read
  const answered = t.messages.findLastIndex((m) => m.k === 'm' && m.by !== (p.me ?? 'jordan'));
  const inline = t.messages.map((m, i) => (stands(m) ? '' : message(m, shown, i, p, t.drafts ?? {}, t.absent, m === pick, i < answered, t.kept)));
  const group = waiting.length ? `<div data-askgroup>${waiting.map((id) => `<div data-askcard="${E(id)}"></div>`).join('')}</div>${moreFor(mineAsks.filter((x) => !waiting.includes(x.id)).length)}` : '';
  // a chat with one agent takes that agent's colour, on the box and on your own bubbles, as on the computer
  const mate = t.of?.agent ?? (t.project.id === 'c' && !to ? soleLead(t.thread.who, t.thread.lead) : '');
  const colour = (mate && faceKnown(mate) && COLOURS[recipe(mate).colour]?.body) || '';
  return `<div class="sc"><div class="edge"></div>${needLine(t, asks)}<div class="at pg thr"><div class="chat${short || (d && !long) ? ' has-dr' : ''}"${colour ? ` data-tint style="--c:${E(colour)}"` : ''}>${t.older === undefined ? '' : '<button class="ms-earlier" data-a="earlier">Show earlier messages</button>'}${talk(inline, t.messages, going)}${t.messages.length || going || a ? '' : untouched(t, p, !!d || t.paused === true)}${long ? line : ''}<div data-asklinks></div></div></div>${top(t.of && !t.of.back ? nameOf(t.of.agent, p) : t.thread.n || (to ? nameOf(to, p) : 'Chat'), t.of ? '' : t.project.n, `<button class="rbtn vg vg-btn" data-a="chatmenu" aria-label="Chat options" title="Chat options">${I.more}</button>${chrome ? `<button class="rbtn vg vg-btn" data-a="chromeopen" data-id="${E(chrome)}" aria-label="Chrome and terminal" title="Chrome and terminal">${I.monitor}</button>` : ''}<button class="rbtn vg vg-btn" data-a="huddle" data-id="${E(t.thread.id)}" aria-label="Huddle" title="Huddle">${I.wave}</button>`, !t.of ? (t.project.n && t.project.id !== 'c' ? { goal: t.project.id } : { renames }) : t.of.back ? { up: { thread: `c:${t.of.back}`, n: nameOf(t.of.agent, p) } } : { threads: t.of.agent })}<div class="cm-dock">${t.thread.hidingOff ? `<p class="ms-unhid" role="status">${HIDING_OFF}</p>` : ''}${group || pinned}${short ? `<button class="sh-name" data-a="shorter">Rename to ${E(short.to)}</button>` : ''}${line && !long ? line : ''}${composer(box, draft, true, colour, boxFace(t, draft, p))}${under}</div></div>`;
}

/** A chat read again carries codes for names and no members: keep what the screen already says. */
export function keepNames(chat: Thread, shown: Thread | null | undefined): Thread {
  const read = { ...chat, ...(shown?.drafts && !chat.drafts ? { drafts: shown.drafts } : {}), ...(shown?.kept && !chat.kept ? { kept: shown.kept } : {}), ...(shown?.mine !== undefined ? { mine: shown.mine } : {}), ...(shown?.comes ? { comes: shown.comes } : {}), ...(shown?.paused ? { paused: true } : {}) };
  if (!shown || (read.thread.n && read.project.n !== read.project.id)) return read;
  const project = read.project.n === read.project.id ? shown.project.n : read.project.n;
  return { ...read, project: { ...read.project, n: project }, thread: { ...read.thread, n: read.thread.n || shown.thread.n, who: read.thread.who.length ? read.thread.who : shown.thread.who, ...(read.thread.people ?? shown.thread.people ? { people: read.thread.people ?? shown.thread.people! } : {}) } };
}
