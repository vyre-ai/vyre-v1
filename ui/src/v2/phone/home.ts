// The Home screen of the phone: the top line, one card per project, the composer. Pure functions of the data; every value from data goes through esc().
import { fileSays } from '../shell/home.ts';
import { figure } from '../shell/tile.ts';
import { beginHtml } from '../begin.ts';
import { faceSvg, normState } from '../faces/draw.ts';
import { esc } from '../esc.ts';
import { lookSigns } from './account.ts';
import { asideRows, cardSwipe, goneProjects } from './archive.ts';
import { I } from './icons.ts';
import type { Asks, Card, CatchUp, Home } from './types.ts';
import { dropMenu } from './sheet.ts';
const AGENTS = ['mira', 'otto', 'sage', 'rook', 'assistant'];

const E = esc;

export const face = (k: string, s: number, state = 'awake'): string =>
  `<span class="vf" data-agent="${E(k)}" data-size="${s}" data-state="${E(state)}" style="--s:${s}px">${AGENTS.includes(k) || k.startsWith('agt_') ? faceSvg(k, s, normState(state)) : ''}</span>`;

/** The trajectory as a thin line with a dot at its end. */
function path(series: number[], w: number, h: number, pad: number): { d: string; ex: number; ey: number } {
  const mn = Math.min(...series);
  const mx = Math.max(...series);
  const rg = mx - mn || 1;
  const n = Math.max(1, series.length - 1);
  const x = (i: number): number => pad + ((w - 2 * pad) * i) / n;
  const y = (v: number): number => h - pad - ((h - 2 * pad) * (v - mn)) / rg;
  const d = series.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
  return { d, ex: x(series.length - 1), ey: y(series[series.length - 1] ?? 0) };
}

/** The middle of a card: the number with its line, and the trajectory with one word. */
function mid(p: Card, clock: () => number): string {
  if (p.facts) {
    const f = figure(p.facts, clock());
    p = { ...p, num: f.big, of: f.of };
  }
  if (p.steps) {
    const at = p.stepAt ?? 0;
    return `<span class="pc-m"><span class="pc-num"><b class="w">${E(p.steps[at])}</b><span>step ${at + 1} of ${p.steps.length}</span></span><span class="pc-trw"><span class="pc-steps">${p.steps.map((_x, j) => `<i class="${j < at ? 'done' : j === at ? 'now' : ''}"></i>`).join('')}</span><span class="pc-st">${E(p.st)}</span></span></span>`;
  }
  if (p.word) return `<span class="pc-m"><span class="pc-num"><b class="w">${E(p.num)}</b><span>${E(p.of)}</span></span><span class="pc-trw"><span class="pc-st">${E(p.st)}</span></span></span>`;
  if (!p.series || p.series.length < 2) return `<span class="pc-m"><span class="pc-num"><b>${E(p.num)}</b><span>${E(p.of)}</span></span><span class="pc-trw"><span class="pc-st">${E(p.st)}</span></span></span>`;
  const t = path(p.series, 116, 42, 4);
  return `<span class="pc-m"><span class="pc-num"><b>${E(p.num)}</b><span>${E(p.of)}</span></span><span class="pc-trw"><svg class="pc-tr" viewBox="0 0 116 42" aria-hidden="true"><path d="${t.d}"/><circle cx="${t.ex.toFixed(1)}" cy="${t.ey.toFixed(1)}" r="3"/></svg><span class="pc-st">${E(p.st)}</span></span></span>`;
}

/** Why a request cannot wait, as a sentence; empty when nobody recorded it. */
export const urgentWhy = (u?: string | true): string => (typeof u === 'string' ? u.charAt(0).toUpperCase() + u.slice(1) : '');

/** One project: the outcome and one sentence; under it the question in amber if one waits (it opens the decision), and the money if any was spent. */
export function card(p: Card, clock: () => number = () => 0): string {
  const a = p.ask;
  const urg = a?.urgent ? `<em class="urg">Urgent</em> ` : '';
  const why = urgentWhy(a?.urgent) ? ` <span class="urg-w">${E(urgentWhy(a?.urgent))}</span>` : '';
  /* a goal that waits for Start: the button is on the card */
  const waits = a?.start
    ? `<div class="pca pca-start"><span>${E(a.q)}${a.allows ? `<small>${E(a.allows)}</small>` : ''}</span><button class="pca-go" data-a="start" data-id="${E(a.start)}">Start</button></div>`
    : '';
  /* "Missed its date" already says it, so neither the figure nor the sentence of how it ended says it again, as on the computer */
  const figureRow = a?.start || (a?.missed && p.word) ? '' : mid(a?.missed ? { ...p, st: '' } : p, clock);
  return `<div class="wg p sz-m" data-card="${E(p.id)}"><div class="pc"><button class="pcm" data-a="room" data-id="${E(p.id)}"><b class="pc-n">${E(p.n)}</b>${figureRow}${a?.missed ? '' : `<span class="pc-s">${E(p.now)}</span>`}</button>${waits || (a ? `<button class="pca" data-a="ask" data-id="${E(a.id)}" data-job="${E(p.id)}">${urg}${E(a.q)}${why}</button>` : '')}${p.spend ? `<span class="pc-c">${E(p.spend)}</span>` : ''}</div></div>`;
}

const count = (icon: string, n: number, act: string, label: string, amber: boolean): string =>
  n ? `<button class="hm-c${amber ? ' am' : ''}" data-a="${act}" aria-label="${n} ${E(label)}" title="${n} ${E(label)}">${icon}<b>${n}</b></button>` : '';

/** `voice`: in a chat, while there is nothing to send, the Send button is the voice button. `lead`: the face of who answers, first in the box. */
export function composer(placeholder: string, draft: string, voice = false, colour = '', lead = ''): string {
  const talk = voice ? '<button class="vm" data-a="voice" aria-label="Voice mode" title="Voice mode">' + I.mic + '</button>' : '';
  /* a chat has no camera button, as drawn: the plus opens the phone's own chooser, which takes a picture too, and the hint keeps its room */
  const camera = voice ? '' : '<button class="cm-pic" data-a="photo" aria-label="Take a picture" title="Take a picture">' + I.camera + '</button>';
  return `<div class="cm v-box${draft ? ' has' : ''}"${colour ? ` style="--c:${E(colour)}"` : ''}><div class="cx-words"><textarea class="field" data-in="draft" rows="2" placeholder="${E(placeholder)}" enterkeyhint="enter" autocomplete="off" autocapitalize="sentences" aria-label="${E(placeholder)}">${E(draft)}</textarea></div><div class="cx-tools">${lead}<button class="cm-p" data-a="plus" aria-label="Add a file" title="Add a file">${I.plus}</button>${camera}<span class="cx-gap"></span>${talk}<button class="snd" data-a="send" aria-label="Send" title="Send">${I.send}</button></div></div>`;
}

/** While away: what needs the person, what was done meanwhile (each with Undo), what changed. The check marks it read. */
export function catchup(c: CatchUp): string {
  const need = (x: CatchUp['needs'][number]): string => `<button class="cu-r" data-a="cuopen" data-id="${E(x.id)}"><span class="cu-t"><b>${x.urgent ? '<em class="urg">Urgent</em> ' : ''}${E(x.t)}</b><span>${E(x.l)}</span></span>${I.chev}</button>`;
  const done = (d: CatchUp['done'][number]): string => `<div class="cu-d${d.undone ? ' un' : ''}"><span>${E(d.t)}</span><button data-a="cuundo" data-id="${E(d.id)}"${d.undone ? ' disabled' : ''}>${d.undone ? 'Undone' : 'Undo'}</button></div>`;
  return `<div class="wg wide cu" data-w="cu"><div class="cu-h"><b>Needs you</b><button class="ic-only" data-a="curead" aria-label="Mark as read" title="Mark as read">${I.check}</button></div>${c.needs.map(need).join('')}${c.more > 0 ? `<button class="cu-m" data-a="asks">${c.more} more</button>` : ''}<div class="cu-h"><b>Done while you were away</b></div>${c.done.map(done).join('')}<div class="cu-h"><b>Changed</b></div>${c.changed.map((t) => `<p class="cu-c">${E(t)}</p>`).join('')}</div>`;
}

/** Home's cards and count do not carry the waiting questions on a real Space; they come from the same list the ask screen reads. */
export function withAsks(h: Home, asks: Asks | null): Home {
  if (!asks || !h.asksApart) return h;
  const cards = h.cards.map((c) => {
    const a = c.ask ?? asks.asks.find((x) => x.job && (x.job === c.id || x.job === c.projectId));
    // the goal's own question carries no urgency; the same request in the list of asks does
    const urgent = a?.urgent ?? asks.asks.find((x) => x.id === a?.id)?.urgent;
    return a ? { ...c, ask: { ...a, ...(urgent ? { urgent } : {}) } } : c;
  });
  const name = (job: string): string => h.cards.find((c) => c.id === job || c.projectId === job)?.n ?? '';
  const catchup = h.catchup && !h.catchup.needs.length
    ? { ...h.catchup, needs: asks.asks.slice(0, 3).map((a) => ({ id: a.id, t: a.q, urgent: !!a.urgent, l: name(a.job) })), more: Math.max(0, asks.total - 3) }
    : h.catchup;
  return { ...h, needs: asks.total, cards, ...(catchup ? { catchup } : {}) };
}

const needWords = (n: number): string => (n === 1 ? '1 thing needs you' : `${n} things need you`);

const waits = (c: Card): number => (c.ask ? (c.ask.urgent ? 2 : 1) : 0);

/** The short list under your picture. Mail is in it unless unread mail already has its own count on the top line. */
const meList = (mail: boolean): string => {
  const row = (to: string, t: string): string => `<button role="menuitem" data-a="me-go" data-to="${to}">${t}</button>`;
  return dropMenu('me', 'You', `${row('newproject', 'New project')}${row('team', 'Your agents')}${row('members', 'Team')}${mail ? row('mail', 'Mail') : ''}${row('settings', 'Settings')}${row('spaces', 'Account')}${row('report', 'Feedback')}<span class="hm-lk" role="group" aria-label="Colours">${lookSigns()}</span>`);
};

export function viewHome(h: Home, draft: string, person: string, menu = false, navOpen = false, clock: () => number = () => 0): string {
  const cards = [...h.cards].sort((a, b) => waits(b) - waits(a));
  const navList = (): string => {
    const row = (to: string, label: string): string =>
      `<button data-a="nav-go" data-to="${to}" role="menuitem">${E(label)}</button>`;
    return dropMenu('space', 'Go to', row('chats', 'Chats')
      + row('forum', 'Forum')
      + row('files', 'Files')
      + row('dashboard', 'Dashboard')
      + row('mail', 'Mail')
      + row('calendar', 'Calendar')
      + row('tasks', 'Tasks')
      + row('data', 'Data')
      + row('autos', 'Automations')
      + row('vault', 'Vault')
      + row('team', 'Team')
      + row('settings', 'Settings'), ' style="left:-6px;right:auto"');
  };
  return `<div class="sc"><div class="hm"><div class="hm-h"><div class="hm-n"><button class="nwb" data-a="space" aria-haspopup="menu" aria-expanded="${navOpen}"><b>${E(h.space || 'Home')}</b></button>${navOpen ? navList() : ''}<span class="hm-s">${count(I.inbox, h.needs, 'asks', h.needs === 1 ? 'needs you' : 'need you', true)}${count(I.mail, h.messages, h.chats ? 'chats' : 'mail', h.chats ? (h.messages === 1 ? 'new message' : 'new messages') : h.messages === 1 ? 'message' : 'messages', false)}</span></div><button class="hm-se" data-a="search" aria-label="Search" title="Search">${I.search}</button><button class="hm-me" data-a="me" aria-label="You" title="You" aria-haspopup="menu" aria-expanded="${menu}">${person}</button>${menu ? meList(!!h.chats || !h.messages) : ''}</div>
    ${h.awaySince !== undefined ? `<p class="hm-aw">${h.awaySince ? 'Away since ' + E(h.awaySince) : 'Away'}</p>` : ''}
    ${h.file ? `<button class="hm-lic" data-a="file-line" data-id="${E(h.file.file)}">${E(fileSays(h.file))}</button>` : ''}
    ${h.license ? (h.license.press ? `<button class="hm-lic" ${h.license.to ? `data-a="me-go" data-to="${h.license.to}"` : 'data-a="settings"'}>${E(h.license.text)}</button>` : `<p class="hm-lic">${E(h.license.text)}</p>`) : ''}
    <div class="scrs"><div class="scrt"><div class="scr">${h.cards.length || h.needs || h.catchup ? (h.ideas ?? '') : ''}<div class="wgrid">${h.catchup ? catchup(h.catchup) : ''}${cards.map((c) => cardSwipe(card(c, clock), c.id, c.n, c.projectId, h.swiped === c.id)).join('')}${h.cards.length || h.catchup ? '' : (h.needs ? `<p class="wempty"><button data-a="asks">${needWords(h.needs)}</button></p>` : beginHtml('data-a', (h.made ?? []).map((a) => ({ ...a, face: face(a.id, 32) })), h.license?.to === 'ai', h.hello))}</div>${asideRows(h.aside ?? [], !!h.asideOpen)}${goneProjects(h.gone ?? [], !!h.goneOpen)}</div></div></div></div>
    ${h.asked ? `<div class="cm-dock">${h.asked}${composer(h.placeholder, draft)}</div>` : composer(h.placeholder, draft)}</div>`;
}
