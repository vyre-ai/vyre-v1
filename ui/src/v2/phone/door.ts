// The pages in front of the app: signed out, a link sent, an expired link, a used invite, a Space not answering, an invitation. Pure function of the data.
import { CastName } from '../cast.ts';
import { esc } from '../esc.ts';
import type { Door } from './types.ts';

const E = esc;

export function viewDoor(d: Door, note: string): string {
  const btn = (b: Door['buttons'][number], i: number): string => `<button class="dbt${b.main ? ' go' : ''}" data-a="door" data-i="${i}">${E(b.t)}</button>`;
  return `<div class="sc"><div class="dr"><p class="dr0">${CastName("northwind")}</p><h1>${E(d.title)}</h1><p class="dr1">${E(d.text)}</p>${note ? `<p class="dr2">${E(note)}</p>` : ''}<div class="drb">${d.buttons.map(btn).join('')}${d.link ? `<p class="dq"><button class="w" data-a="doorlink" data-to="${E(d.link.to)}">${E(d.link.t)}</button></p>` : ''}</div></div></div>`;
}
