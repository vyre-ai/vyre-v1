// What a project cost: one total, then by tool and by thread. Only real money, and nothing at zero. Pure function of the data.
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import type { Spent } from './types.ts';

const E = esc;

export function viewSpent(d: Spent): string {
  const rows = (xs: Array<[string, string]>): string => xs.map(([n, v]) => `<div class="spr"><span>${E(n)}</span><span>${E(v)}</span></div>`).join('');
  const body = d.total
    ? `<p class="mh1">Spent ${E(d.total)}</p>${d.byTool.length ? `<h4>By tool</h4>${rows(d.byTool)}` : ''}${d.byThread.length ? `<h4>By thread</h4>${rows(d.byThread)}` : ''}`
    : '<p class="mh1">Nothing was spent.</p>';
  return `<div class="sc"><div class="edge"></div><div class="at pg">${body}</div><div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap"><small>${E(d.project.n)}</small>Spent</span><span class="rbtn"></span></div></div>`;
}
