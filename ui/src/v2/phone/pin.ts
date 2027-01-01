// The request that stands above the message box, as drawn: who asks, the question, one press for yes, Details, and how many more wait.
import { esc } from '../esc.ts';
import { face, urgentWhy } from './home.ts';
import type { AskFull } from './types.ts';

const E = esc;

/** The word for one press, as on the request's own page. Nothing where it must be read whole, written or chosen first. */
export function oneYes(a: AskFull): string {
  if (a.open || a.keys || a.words || a.start || a.missed || a.steps || a.allows || a.reply === 'only') return '';
  if (a.only) return a.only.label;
  const pk = Math.max(0, a.ch.findIndex((c) => c[2]));
  if (pk === a.no) return '';
  return a.no === undefined ? 'Allow' : (a.ch[pk]?.[0] ?? 'Allow');
}

export const moreFor = (n: number): string => (n > 0 ? `<button class="pinc-m" data-a="asks">${n} more for this project</button>` : '');

export function pinCard(a: { id: string; q: string; urgent?: string | true }, full: AskFull | undefined, job: string, more: number, state: { hold?: boolean | undefined; err?: string | undefined }): string {
  const open = `data-a="ask" data-id="${E(a.id)}" data-job="${E(job)}"`;
  const yes = full ? oneYes(full) : '';
  const why = urgentWhy(a.urgent);
  return `<div class="pinc vg vg-card"><div class="pinc-h">${full?.by ? face(full.by, 28, 'needs') : ''}<button class="pinc-q" ${open}>${a.urgent ? '<em class="urg">Urgent</em> ' : ''}${E(a.q)}${why ? ` <span class="urg-w">${E(why)}</span>` : ''}</button></div>${state.err ? `<p class="pinc-e" role="alert">${E(state.err)}</p>` : ''}<div class="pinc-b">${yes ? `<button class="pca-go" data-a="pinok" data-id="${E(a.id)}"${state.hold ? ' disabled' : ''}>${E(yes)}</button>` : ''}<button class="pinc-d" ${open}>Details</button></div>${moreFor(more)}</div>`;
}
