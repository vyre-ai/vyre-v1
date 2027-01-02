// Find anything: one field at the thumb, results by kind. Pure functions of the data.
import { castName } from '../cast.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import { stillReading } from '../still-reading.ts';
import { who } from './threads.ts';
import { archivedFoot, backRow, swipeRow } from './archive.ts';
import type { FindResult, Found } from './types.ts';

const E = esc;

/** The sign in front of a result that has no face, by the group it is in, as drawn. */
const SIGN: Record<string, string> = { Projects: I.target, Files: I.file, Tables: I.table };

/** What a row of chats says, the same in the list and under Archived. */
const inside = (o: Found, sign = ''): string => `${o.face ? `<span class="r2l">${who(o.face, 28)}</span>` : sign ? `<span class="r2l">${sign}</span>` : ''}<span class="r2t"><b>${E(o.t)}</b><span>${E(o.r)}</span></span>${o.unread ? '<i class="fr-new" role="img" aria-label="New"></i>' : ''}`;

export function viewFind(d: FindResult, q: string, space: string, list: { swiped?: string; archived?: boolean } = {}): string {
  const here = E(space || 'this space');
  let n = -1;
  const row = (o: Found, sign = ''): string => {
    n++;
    const chat = o.open?.kind === 'chat' && !o.before;
    const html = `<button class="row2 fr${o.before ? ' bef' : ''}${chat ? ' ch' : ''}${o.under ? ' sub' : ''}${o.unread ? ' un' : ''}" data-a="fopen" data-n="${n}">${inside(o, sign)}${I.chev}</button>`;
    return o.key ? swipeRow(html, o.key, o.t, list.swiped === o.key) : html;
  };
  const rows = d.groups.map((g) => `<h4>${E(g.kind)}</h4>${g.items.map((o) => row(o, SIGN[g.kind])).join('')}`).join('');
  const away = (d.archived ?? []).map((o) => backRow(`<button class="row2 fr ch" data-a="chatgo" data-id="${E(o.key!)}">${inside(o)}</button>`, o.key!, o.t));
  const foot = archivedFoot(away, !!list.archived);
  const title = d.chats ? 'Chats' : 'Find anything';
  const hint = d.chats ? 'Search chats' : `Find anything in ${here}`;
  const none = d.chats ? (q ? 'No chat is called that.' : 'No chats yet.') : `Nothing in ${here} is called that.`;
  return `<div class="sc"><div class="edge"></div><div class="at pg fd">${d.reading ? `<p class="dim" role="status">${E(stillReading(d.reading))}</p>` : ''}${rows || (foot ? '' : `<p class="dim">${none}</p>`)}${foot}${d.note ? `<p class="dim">${E(d.note)}</p>` : ''}</div><div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap">${title}</span><span class="rbtn"></span></div>
    <div class="cm cm-find vg vg-cap${q ? ' has' : ''}"><span class="cm-f ph">${I.search}</span><input data-in="find" type="text" placeholder="${hint}" value="${E(q)}" autocomplete="off" aria-label="${hint}"></div></div>`;
}
