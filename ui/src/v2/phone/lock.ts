// The lock screen: while away, ONE grouped notification (Northwind: 3 need you) that expands to Allow, Deny or Open; otherwise one ask as it comes, and a live line.
import { urgentWhy } from './home.ts';
import { CastName, castName } from '../cast.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import type { Lock } from './types.ts';

const E = esc;
const nhead = (t: string): string => `<div class="lk-nh"><span>${CastName("northwind")}</span><span style="flex:none">${E(t)}</span></div>`;

export function viewLock(l: Lock, expanded: boolean): string {
  let stack = '';
  const n = l.urgent.length;
  if (l.away) {
    const line = (u: Lock['urgent'][number]): string => `<span class="lkx-t"><em class="urg">Urgent</em> ${E(u.t)}: ${E(u.why)}<span class="lkw">${E(u.where)}</span></span>`;
    const head = `${castName("northwind")}: ${n} ${n === 1 ? 'needs' : 'need'} you`;
    if (!n) stack = `<div class="lkn vg vg-card">${I.check}<span>Nothing needs you.</span></div>`;
    else if (expanded)
      stack = `<div class="lkg lkgrp vg vg-card open"><button class="lkx-h" data-a="lkx" aria-label="Collapse" aria-expanded="true">${nhead('now')}<b>${E(head)}</b></button>${l.urgent
        .map((u) => `<div class="lkx">${line(u)}<div class="lk-bt">${u.decide ? `<button class="p" data-a="lkok" data-id="${E(u.id)}">Allow</button><button data-a="lkrej" data-id="${E(u.id)}">Deny</button>` : `<button class="p" data-a="lkopen" data-id="${E(u.id)}">Open</button>`}</div></div>`)
        .join('')}</div>`;
    else stack = `<button class="lkg lkgrp vg vg-card" data-a="lkx" aria-label="Expand" aria-expanded="false">${nhead('now')}<b>${E(head)}</b><span class="lkx-l">${l.urgent.map((u) => `<span>${line(u)}</span>`).join('')}</span></button>`;
  } else if (l.ask) {
    const a = l.ask;
    stack = `<div class="lkg vg vg-card">${nhead('now')}<b>${CastName("northwind")}: 1 needs you</b><p>${a.urgent ? '<em class="urg">Urgent</em> ' : ''}${E(a.q)}${urgentWhy(a.urgent) ? ' ' + E(urgentWhy(a.urgent)) + '.' : ''}</p><div class="lk-bt"><button class="p" data-a="lkok" data-id="${E(a.id)}">Allow</button><button data-a="lkrej" data-id="${E(a.id)}">Deny</button><button data-a="lkopen" data-id="${E(a.id)}">Open</button></div></div>`;
  } else stack = `<div class="lkn vg vg-card">${I.check}<span>Nothing needs you.</span></div>`;
  const settled = l.settled.map((t) => `<div class="lkn vg vg-card">${I.check}<span>${E(t)}</span></div>`).join('');
  const live = l.live ? `<div class="lkl vg vg-card"><span>${E(l.live)}</span></div>` : '';
  return `<div class="sc"><div class="lk"><div class="lk-d">${E(l.date)}</div><div class="lk-t" data-a="lkhome">${E(l.time)}</div><div class="lk-stack">${stack}${settled}${live}</div>${l.away ? `<p class="lk-q">Away since ${E(l.since)}</p>` : ''}<button class="lk-up" data-a="lkhome" aria-label="Open Vyre" title="Open Vyre"></button></div></div>`;
}
