// The ask: one decision at a time, with what it would do, the choices, and why it reached the person. Pure functions of the data; every value from data goes through esc().
import { stoppedSaid } from '../shell/stopped.ts';
import { deviceZone } from '../../../../lib/zones.ts';
import { esc } from '../esc.ts';
import { CLOSE_SAYS } from '../missed.ts';
import type { MissedStep } from '../missed.ts';
import { face, urgentWhy } from './home.ts';
import { I } from './icons.ts';
import { nameOf } from './threads.ts';
import type { People } from './threads.ts';
import type { AskFull, Asks, Home } from './types.ts';

const E = esc;

/** Who asks and for which goal, by name, on top of each request. A project with several goals names none. */
export function whoAsks(asks: Asks, people: People | undefined, home: Home | null): Asks {
  const goal = (job: string): string => {
    const own = home?.cards.find((c) => c.id === job);
    const of = home?.cards.filter((c) => c.projectId === job) ?? [];
    return own?.n ?? (of.length === 1 ? of[0]!.n : '');
  };
  // a held act names no goal of its own: the goal whose card shows it does
  const shownOn = (id: string): string => home?.cards.find((c) => c.ask?.id === id)?.n ?? '';
  return { ...asks, asks: asks.asks.map((a) => ({ ...a, ...(a.by && !a.byName ? { byName: nameOf(a.by, people) } : {}), ...(!a.jobN ? { jobN: (a.job && goal(a.job)) || shownOn(a.id) } : {}) })) };
}

/** What the person has opened or chosen on the ask in view. Kept inside one mount. */
export interface AskUi {
  /** Which ask is in view; empty means the first waiting. */
  id: string;
  pick: Record<string, number>;
  /** The rows ticked on a question that takes several. */
  many?: Record<string, number[]>;
  ev: boolean;
  more: boolean;
  how: boolean;
  say: boolean;
  /** The words written for each question, so one never shows under another. */
  notes: Record<string, string>;
  /** An answer is on its way, or has only just landed: the next press waits. */
  hold?: boolean;
  /** The question whose answer is on its way; its box takes no more words. */
  sent?: string;
  /** The person has gone on past a question, so the count says which of the waiting ones is in view. */
  skipped?: boolean;
  /** Said after an approval: the line, until the next ask. */
  done: string;
  /** The server's sentence when it refused; cleared by the next try. */
  err?: string;
  /** The answer being given to a goal that missed its date. */
  missed?: (MissedStep & { min: string }) | null;
}

const reach = (a: AskFull): string => {
  const r = a.reach;
  const rows: Array<[string, string, string]> = [];
  if (r.self) rows.push([face(a.by, 24), `${nameOf(a.by)} could not settle it${a.by === 'mira' ? ' herself' : ''}`, r.self]);
  for (const x of r.asked ?? []) rows.push([face(x.who, 24), 'Asked ' + nameOf(x.who), x.t]);
  if (r.wait) rows.push([I.chev, 'Held it', r.wait]);
  if (r.cost) rows.push([I.chev, 'Waiting costs', r.cost]);
  if (r.rule) rows.push([I.check, 'Always reaches you', r.rule]);
  return `<div class="how">${rows.map(([ic, t, s]) => `<div class="hw"><span class="ico">${ic}</span><div><b>${E(t)}</b><span class="s">${E(s)}</span></div></div>`).join('')}</div>`;
};

/** New date picks the day in place; Close asks once first. */
function missedBar(id: string, goal: string, u: AskUi, off: string): string {
  const b = (cls: string, act: string, label: string): string => `<button class="${cls}" data-a="${act}" data-id="${E(id)}"${off}>${label}</button>`;
  const m = u.missed?.id === goal ? u.missed : null;
  if (!m) return b('ak-go', 'mdate', 'New date') + b('ak-else', 'mclose', 'Close');
  if (m.step === 'close') return `<p class="ak-mday-s">${E(CLOSE_SAYS)}</p>${b('ak-go', 'mend', 'Close it')}${b('ak-else', 'mback', 'Keep it')}`;
  return `<div class="ak-say"><input data-in="mday" type="date" required min="${E(m.min)}" value="${E(m.day)}" aria-label="New date"${off}></div>${b('ak-go', 'msave', 'Save')}${b('ak-else', 'mback', 'Cancel')}`;
}

export function viewAsk(d: Asks, u: AskUi, clock: () => number = () => 0): string {
  const list = d.asks;
  // with more than one waiting, the next can be looked at without deciding this one
  const top = (count: string, more = false): string => `<div class="ak-top"><button class="rbtn" data-a="back" aria-label="Close" title="Close">${I.chevdown}</button>${more ? `<button class="ak-cnt" data-a="askskip" aria-label="${E(count)}. Next question" title="Next question"${u.hold ? ' disabled' : ''}>${E(count)}</button>` : `<span class="ak-cnt">${E(count)}</span>`}<span class="rbtn"></span></div>`;
  if (!list.length)
    return `<div class="sc"><div class="ak">${top('')}<div class="ak-done"><span class="ck-big">${I.check}</span><b>Nothing else needs you.</b><span>${E(u.done || 'Your agents carry on.')}</span></div><button class="ak-fin" data-a="back">Done</button></div></div>`;
  const found = list.find((x) => x.id === u.id);
  // the question on screen stays until it is answered or left, whatever arrives meanwhile
  if (!found && u.id && !u.hold)
    return `<div class="sc"><div class="ak">${top('')}<div class="ak-done"><span class="ck-big">${I.check}</span><b>This one was already answered.</b></div><button class="ak-fin" data-a="nextask">Next question</button></div></div>`;
  const a = found ?? list[0]!;
  if (!u.hold) u.id = a.id;
  if (!found) u.skipped = false;
  const note = u.notes[a.id] ?? '';
  const off = u.hold ? ' disabled' : '';
  // the box says which question it belongs to: it can be on screen before u.id has caught up
  const box = `data-in="note" data-id="${E(a.id)}"${u.hold && u.sent === a.id ? ' readonly' : ''}`;
  const pos = d.total - list.length + 1 + (u.skipped ? Math.max(0, list.indexOf(a)) : 0);
  // an agent's own answers start with none picked: nothing says which it would take
  const pk = u.pick[a.id] ?? (a.keys ? -1 : Math.max(0, a.ch.findIndex((c) => c[2])));
  const ev = a.ev
    ? `<button class="ak-ev${u.ev ? ' on' : ''}" data-a="ui" data-f="ev" aria-expanded="${u.ev}"><span><b>${E(a.evT)}</b><small>${E(a.evS)}</small></span>${I.chevdown}</button>${u.ev ? `<div class="ak-mail">${E(a.ev)}</div>` : ''}`
    : a.evS
      ? `<div class="ak-ev" style="min-height:0;padding:14px 16px"><span><b${a.steps ? ' style="white-space:pre-line"' : ""}>${E(a.evS)}</b></span></div>`
      : '';
  const words = `<div class="ak-say"><input ${box} type="text" placeholder="Say it in your words" value="${E(note)}" autocomplete="off" aria-label="Say it in your words"><button class="snd" data-a="saysend" data-id="${E(a.id)}"${off} aria-label="Send" title="Send">${I.send}</button></div>`;
  const ticked = a.multi ? (u.many?.[a.id] ?? []) : [];
  const on = (i: number): boolean => (a.multi ? ticked.includes(i) : i === pk);
  const answered = (a.multi ? ticked.length > 0 : pk >= 0 && !!a.keys?.length) || (!!a.words && !!note.trim());
  const hint = a.keys?.length ? 'Your own answer' : 'Your answer';
  const own = a.words ? `<div class="ak-say"><input ${box} type="text" placeholder="${hint}" value="${E(note)}" autocomplete="off" aria-label="${hint}"></div>` : '';
  const no = pk === a.no;
  const asked = a.steps ? 'What should change?' : 'Why not?';
  const why = no ? `<div class="ak-say"><input ${box} type="text" placeholder="${asked} (optional)" value="${E(note)}" autocomplete="off" aria-label="${asked}"></div>` : '';
  const reply = a.reply === 'none' ? '' : '<button class="ak-else" data-a="say">Reply</button>';
  const bar = a.missed
    ? missedBar(a.id, a.missed, u, off)
    : a.keys
    ? `${own}<button class="ak-go" data-a="approve" data-id="${E(a.id)}"${u.hold || !answered ? ' disabled' : ''}>Answer</button>${a.later ? `<button class="ak-else" data-a="later" data-id="${E(a.id)}"${off}>${E(a.later)}</button>` : ''}${a.open ? `<button class="ak-else" data-a="askread" data-id="${E(a.id)}">Open the chat</button>` : ''}`
    : a.start
    ? `<button class="ak-go" data-a="approve" data-id="${E(a.id)}"${off}>Start</button>`
    : a.open
    ? `<button class="ak-go" data-a="askread" data-id="${E(a.id)}">${a.open.kind === 'link' ? 'Type the number' : 'Open'}</button>${a.later ? `<button class="ak-else" data-a="later" data-id="${E(a.id)}"${off}>${E(a.later)}</button>` : ''}`
    : a.only
    ? `<button class="ak-go" data-a="approve" data-id="${E(a.id)}"${off}>${E(a.only.label)}</button>${a.later ? `<button class="ak-else" data-a="later" data-id="${E(a.id)}"${off}>${E(a.later)}</button>` : ''}`
    : a.reply === 'only'
    ? words
    : u.say
      ? `${words}<button class="ak-else" data-a="sayno">Back to the choices</button>`
      : `${why}<button class="ak-go" data-a="approve" data-id="${E(a.id)}"${off}>${E(a.no === undefined ? 'Allow' : (a.ch[pk]?.[0] ?? 'Allow'))}</button>${reply}`;
  // neither a yes nor a no: it waits on Home until it is brought back. Your own work has only Done: nobody asks you anything there
  const aside = a.kind && !a.shared && !(a.only && !a.later) && !a.start && !a.missed && !u.say ? `<button class="ak-else" data-a="askaside" data-id="${E(a.id)}"${off}>Set aside</button>` : '';
  return `<div class="sc"><div class="ak">${top(`${pos} of ${d.total}`, list.length > 1)}
    <div class="ak-body">${a.by ? `<div class="ak-by" data-k="${E(a.by)}">${face(a.by, 28, 'needs')}<span><b>${E(a.byName ?? nameOf(a.by))}</b>${a.jobN ? `, ${E(a.jobN)}` : ''}</span></div>` : a.start || a.missed || a.jobN ? `<div class="ak-by"><span><b>${E(a.jobN)}</b></span></div>` : ''}
      <h2 class="ak-q">${a.urgent ? '<em class="urg">Urgent</em> ' : ''}${a.see && !a.open ? `<button class="ak-see" data-a="asksee" data-id="${E(a.id)}" title="Open the chat">${E(a.q)}</button>` : E(a.q)}</h2>
      ${urgentWhy(a.urgent) ? `<div class="ak-cost">${E(urgentWhy(a.urgent))}</div>` : ''}
      ${a.stoppedAt === undefined ? '' : `<div class="ak-cost">${E(stoppedSaid(a.stoppedAt, clock(), deviceZone()))}</div>`}
      ${u.err ? `<div class="ak-cost" role="alert">${E(u.err)}</div>` : ''}
      ${a.plan ? `<ol class="ak-plan">${a.plan.map((t) => `<li>${E(t)}</li>`).join('')}</ol>` : ''}
      ${a.allows ? `<p class="ak-allows">${E(a.allows)}</p>` : ''}
      ${ev}
      <div class="ak-ch${a.multi ? ' many' : ''}">${a.ch.map((c, i) => `<button class="ck${on(i) ? ' on' : ''}" data-a="pick" data-id="${E(a.id)}" data-i="${i}" aria-pressed="${on(i)}"><span class="rd"></span><span><b>${E(c[0])}${c[2] ? `<em>${E(nameOf(a.by))} suggests</em>` : ''}</b><span class="s">${E(c[1])}</span></span></button>`).join('')}</div>
      ${a.more.length || Object.keys(a.reach).length ? `<div class="ak-ln"><span></span><span class="r">${a.more.length ? `<button data-a="ui" data-f="more" class="${u.more ? 'on' : ''}" aria-expanded="${u.more}">More</button>` : ''}${Object.keys(a.reach).length ? `<button data-a="ui" data-f="how" class="${u.how ? 'on' : ''}" aria-expanded="${u.how}">Why am I seeing this</button>` : ''}</span></div>` : ''}
      ${u.more ? `<ul class="ak-more">${a.more.map((t) => `<li>${E(t)}</li>`).join('')}</ul>` : ''}
      ${u.how ? reach(a) : ''}
    </div><div class="ak-bar">${reply && aside && bar.endsWith(reply) ? `${bar.slice(0, -reply.length)}<div class="ak-two">${reply}${aside}</div>` : bar + aside}</div></div></div>`;
}
