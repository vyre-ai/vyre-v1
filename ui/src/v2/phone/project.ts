// A project's state: the team, then Overview, Plan and Decisions. A piece of the plan opens as a sheet with what it is done when. Pure functions of the data.
import { DRAFT_LINE, startAllows } from '../start.ts';
import { startButton } from './threads.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import { nameOf, who } from './threads.ts';
import type { Board3, BoardItem, Piece, ProjectState } from './types.ts';

const E = esc;

export interface ProjectUi {
  tab: 'overview' | 'plan' | 'decisions';
  piece: string;
  kind: 'question' | 'decision' | 'fact';
  text: string;
}

const row = (o: { a: string; d: string; lead: string; n: string; l?: string; am?: string }): string =>
  `<button class="row2 pcr" data-a="${o.a}" ${o.d}><span class="r2l">${o.lead}</span><span class="r2t"><b>${E(o.n)}</b>${o.l ? `<span>${E(o.l)}</span>` : ''}${o.am ? `<em>${E(o.am)}</em>` : ''}</span>${I.chev}</button>`;

const crit = (p: Piece): string => {
  const n = p.points.length;
  const met = p.points.filter((x) => x[2] === 1).length;
  const open = p.points.filter((x) => x[2] === 0).length;
  return open ? `${n} criteria, ${met} met, ${open} open` : p.state === 'done' ? `${n} criteria, all met` : `${n} criteria`;
};
/** The person holds a piece when its owner is the person looking. */
let me = '';
const mine = (p: Piece): boolean => p.owner === me;

function plan(pieces: Piece[]): string {
  const groups: Array<[string, (p: Piece) => boolean]> = [
    ['Needs you', (p) => mine(p) || p.state === 'needs'],
    ['Running and waiting', (p) => !mine(p) && p.state !== 'needs' && p.state !== 'done'],
    ['Done', (p) => p.state === 'done'],
  ];
  const used = new Set<string>();
  return groups
    .map(([t, f]) => {
      const rows = pieces.filter((p) => !used.has(p.id) && f(p));
      rows.forEach((p) => used.add(p.id));
      return rows.length ? `<h4>${t}</h4>${rows.map((p) => row({ a: 'piece', d: `data-id="${E(p.id)}"`, lead: who(p.owner ?? p.agent, 28), n: p.t, l: p.state === 'needs' || mine(p) || p.state === 'done' ? crit(p) : p.status, am: p.state === 'needs' || mine(p) ? (mine(p) ? 'Yours: ' + p.stand : p.status) : '' })).join('')}` : '';
    })
    .join('');
}

const item = (x: BoardItem): string => `<div class="bdr"><span>${E(x[3])}</span><em>${E(nameOf(x[1]))}, ${E(x[2])}. ${E(x[6])}</em></div>`;
function decisions(board: Board3, u: ProjectUi): string {
  const kw = (['question', 'decision', 'fact'] as const).map((k) => `<span role="button" tabindex="0" class="w${u.kind === k ? ' on' : ''}" data-a="bkind" data-k="${k}">${{ question: 'Question', decision: 'Decision', fact: 'Fact' }[k]}</span>`).join(', ');
  const ph = u.kind === 'question' ? 'What to ask the team' : u.kind === 'fact' ? 'What is true' : 'What was decided';
  const grp = ([['questions', 'Open questions'], ['decisions', 'Decisions'], ['facts', 'Facts']] as const).map(([k, t]) => (board[k].length ? `<h4>${t}</h4>${board[k].map(item).join('')}` : '')).join('');
  return `<p class="kw0">${kw}</p><div class="fld"><input data-in="bdin" placeholder="${E(ph)}" value="${E(u.text)}" autocomplete="off" aria-label="${E(ph)}"><button class="go2" data-a="bdadd">Add</button></div>${grp}`;
}

function overview(d: ProjectState): string {
  const rows = d.overview.map(([l, ps]) => `<div class="ov-r"><dt>${E(l)}</dt><dd>${ps.map((t) => `<p>${E(t)}</p>`).join('')}</dd></div>`).join('');
  const spent = d.spent ? `<div class="ov-r"><dt>Spent</dt><dd><button class="spb" data-a="spent" data-id="${E(d.id)}"><b>Spent ${E(d.spent)}</b>${I.chev}</button></dd></div>` : '';
  return `<dl class="ov">${rows}${spent}</dl>${d.automated ? `<p class="ov-a">${E(d.automated)}</p>` : ''}`;
}

function sheet(p: Piece): string {
  const m = mine(p);
  const pts = p.points.map(([a, b, f]) => `<div class="crt${f === 0 ? ' open' : ''}"><span class="cm2">${f === 1 || (f === undefined && p.state === 'done') ? I.check : ''}</span><span><b>${E(a)}</b><em>${E(b)}</em></span></div>`).join('');
  const act = p.state === 'done' ? '' : `<div class="sn"><button class="bigb${m ? '' : ' go'}" data-a="assign" data-id="${E(p.id)}" data-to="${E(m ? p.agent : me)}">${m ? 'Assign to ' + E(nameOf(p.agent)) : 'Assign to me'}</button></div>`;
  return `<div class="bsl"><div class="scrim2 on" data-a="piecex"></div><div class="bs open tall" role="dialog" aria-label="${E(p.t)}"><div class="bs-g"><i></i></div><div class="bs-h"><button class="bk ic-only" data-a="piecex" aria-label="Back" title="Back">${I.back}</button><span></span></div><div class="bs-body"><h3 class="pt">${E(p.t)}</h3><p class="ln">${E(nameOf(p.owner ?? p.agent))} has this piece, asked by ${E(nameOf(p.by))}. <span class="${p.state === 'needs' || m ? 'am' : ''}">${E(m ? 'Yours: ' + p.stand : p.status)}.</span></p><h4>Done when</h4>${pts}<p class="hint">${E(crit(p))}.</p>${act}</div></div></div>`;
}

export function viewProject(d: ProjectState, pieces: Piece[], board: Board3, u: ProjectUi): string {
  me = d.me;
  const tab = (k: ProjectUi['tab'], t: string): string => `<button class="${u.tab === k ? 'on' : ''}" role="tab" aria-selected="${u.tab === k}" data-a="ptab" data-k="${k}">${t}</button>`;
  const body = u.tab === 'plan' ? plan(pieces) : u.tab === 'decisions' ? decisions(board, u) : overview(d);
  const open = pieces.find((p) => p.id === u.piece);
  const team = `<div class="tr"><span class="tr-f">${d.team.map((k) => `<span class="tr-i">${who(k, 30)}</span>`).join('')}</span><span class="tr-l"><b>${E(nameOf(d.lead))} leads</b></span></div>`;
  return `<div class="sc"><div class="edge"></div><div class="at pg">${team}${d.draft ? `<div class="gdl in"><span>${DRAFT_LINE}${d.allows?.length ? ` ${E(startAllows(d.allows))}` : ''}</span>${startButton(d.id)}</div>` : ''}<div class="tabs st" role="tablist">${tab('overview', 'Overview')}${tab('plan', 'Plan')}${tab('decisions', 'Decisions')}</div><div class="stp2">${body}</div></div><div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap"><span class="cap-t">${E(d.n)}</span></span><button class="rbtn vg vg-btn" data-a="search" aria-label="Search" title="Search">${I.search}</button></div>${open ? sheet(open) : ''}</div>`;
}
