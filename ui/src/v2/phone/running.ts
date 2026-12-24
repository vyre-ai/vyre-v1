// Running: every automation as a sentence, by project, from the same answer the desktop's board reads (`run.board`). Trouble is said once, in amber, above the list.
import { esc } from '../esc.ts';
import { NOTE } from '../run/board.ts';
import type { Board, Loop } from '../run/types.ts';
import { I } from './icons.ts';
import { person } from './threads.ts';

const E = esc;
void person;

const row = (l: Loop, paused: boolean): string => {
  const am = (l.fixed || l.stuck) && !paused ? l.last : '';
  return `<button class="row2 rn" data-a="loopopen" data-id="${E(l.id)}"><span class="r2t"><b>${E(l.n)}</b><span>${E(paused ? 'Paused' : l.when)}</span>${am ? `<em>${E(am)}</em>` : !paused ? `<span>${E(l.last)}</span>` : ''}</span><span class="r2r">${E(paused ? '' : l.next)}</span>${I.chev}</button>`;
};

export function viewRunning(b: Board): string {
  const paused = (l: Loop): boolean => !!l.paused;
  const n = b.loops.filter((l) => !paused(l)).length;
  const np = b.loops.length - n;
  const note = b.fail ? NOTE[b.fail] : undefined;
  const broke = b.loops.some((l) => !paused(l) && (l.last === 'Failed' || l.last === 'Stopped'));
  const head = `<p class="mh1">${n} running${np ? `, ${np} paused` : ''}.${note || broke ? '' : ' All fine.'}</p>`;
  const trouble = note ? `<p class="ln${note.ok ? '' : ' am'}">${E(note.s)}</p><p class="ln g">${E(note.d)}</p>` : '';
  const groups = b.projects
    .map((p) => {
      const ls = b.loops.filter((l) => l.p === p.id);
      return ls.length ? `<h4>${E(p.n)}</h4>${ls.map((l) => row(l, paused(l))).join('')}` : '';
    })
    .join('');
  return `<div class="sc"><div class="edge"></div><div class="at pg">${head}${trouble}${groups}</div><div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap">Automations</span><button class="rbtn vg vg-btn" data-a="search" aria-label="Search" title="Search">${I.search}</button></div></div>`;
}
