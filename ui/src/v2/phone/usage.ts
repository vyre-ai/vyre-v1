// Usage: where the person's minutes went (the one place they are shown), what the agents did with them, and ways to give time back. Pure functions of the data.
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import type { Usage } from './types.ts';

const E = esc;
const mins = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

export function viewUsage(d: Usage): string {
  const max = Math.max(...d.rows.map((r) => r.att), 1);
  const saved = d.give.filter((g) => g.on).reduce((x, g) => x + g.save, 0);
  const rows = [...d.rows]
    .sort((a, b) => b.att - a.att)
    .map((r) => `<button class="ar" data-a="room" data-id="${E(r.id)}"><span class="ar-t"><b>${E(r.n)}</b><span>${r.att} min</span></span><span class="ar-b"><i style="width:${Math.round((r.att / max) * 100)}%"></i></span><span class="ar-s">${E(r.per)}${r.deep ? ' · ' + mins(r.deep) + ' of deep work' : ''}</span></button>`)
    .join('');
  const give = d.give
    .map((g) => g.on
      ? `<div class="gv done">${I.check}<div class="gv-t"><b>${E(g.done)}</b><span>About ${g.save} min a week back.</span></div><button class="gv-b" data-a="give" data-id="${E(g.id)}">Undo</button></div>`
      : `<div class="gv"><div class="gv-t"><b>${E(g.t)}</b><span>${E(g.why)} <em>${g.save} min a week.</em></span></div><button class="gv-b" data-a="give" data-id="${E(g.id)}">Do it</button></div>`)
    .join('');
  const minutes = d.supervision !== undefined && d.deep !== undefined;
  const money = d.spentBy?.length ? `<h4>Where the money went</h4>${d.spentBy.map(([n, v]) => `<div class="spr"><span>${E(n)}</span><span>${E(v)}</span></div>`).join('')}` : '';
  return `<div class="sc"><div class="edge"></div><div class="at">${minutes ? `<div class="at-two"><div><b>${mins(d.deep ?? 0)}</b><span>Deep work</span><em>Time you chose to spend inside your projects.</em></div><div class="sv"><b>${mins(d.supervision ?? 0)}</b><span>Supervision</span><em>Time the work took from you: deciding, checking, reading, fixing.</em></div></div>` : ''}
    ${d.spent || d.line ? `<p class="at-l">${d.spent ? `${E(d.spent)} spent${d.spentFor ? ' ' + E(d.spentFor) : ''}. ` : ''}${E(d.line ?? '')}</p>` : ''}${money}${d.rows.length ? `<h4>Where supervision went</h4>${rows}` : ''}${d.give.length ? `<h4>Give time back${saved ? ', ' + saved + ' min a week so far' : ''}</h4>${give}` : ''}</div>
    <div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap">Usage</span></div></div>`;
}
