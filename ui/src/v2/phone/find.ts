// Find anything: one field at the thumb, results by kind. Pure functions of the data.
import { castName } from '../cast.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import { stillReading } from '../still-reading.ts';
import { who } from './threads.ts';
import type { FindResult } from './types.ts';

const E = esc;

export function viewFind(d: FindResult, q: string, space: string): string {
  const here = E(space || 'this space');
  const flat = d.groups.flatMap((g) => g.items);
  let n = -1;
  const rows = d.groups
    .map((g) => `<h4>${E(g.kind)}</h4>${g.items.map((o) => { n++; const chat = o.open?.kind === 'chat' && !o.before; return `<button class="row2 fr${o.before ? ' bef' : ''}${chat ? ' ch' : ''}${o.under ? ' sub' : ''}${o.unread ? ' un' : ''}" data-a="fopen" data-n="${n}">${o.face ? `<span class="r2l">${who(o.face, 28)}</span>` : ''}<span class="r2t"><b>${E(o.t)}</b><span>${E(o.r)}</span></span>${o.unread ? '<i class="fr-new" role="img" aria-label="New"></i>' : ''}${I.chev}</button>`; }).join('')}`)
    .join('');
  void flat;
  const title = d.chats ? 'Chats' : 'Find anything';
  const hint = d.chats ? 'Search chats' : `Find anything in ${here}`;
  const none = d.chats ? (q ? 'No chat is called that.' : 'No chats yet.') : `Nothing in ${here} is called that.`;
  return `<div class="sc"><div class="edge"></div><div class="at pg fd">${d.reading ? `<p class="dim" role="status">${E(stillReading(d.reading))}</p>` : ''}${rows || `<p class="dim">${none}</p>`}${d.note ? `<p class="dim">${E(d.note)}</p>` : ''}</div><div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap">${title}</span><span class="rbtn"></span></div>
    <div class="cm cm-find vg vg-cap${q ? ' has' : ''}"><span class="cm-f ph">${I.search}</span><input data-in="find" type="text" placeholder="${hint}" value="${E(q)}" autocomplete="off" aria-label="${hint}"></div></div>`;
}
