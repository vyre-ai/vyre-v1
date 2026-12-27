// What stands in the place of a screen that could not be read: one sentence, and Back everywhere but on Home.
import { esc } from '../esc.ts';
import { top } from './threads.ts';

export const whatOf = (view: string): 'chat' | 'page' => (view === 'thread' || view === 'talk' ? 'chat' : 'page');

/** Vyre answered, and the answer was no. */
export const goneLine = (view: string): string => (view === 'thread' ? 'This chat is not here, or you may not see it.' : 'This could not be read. Nothing was changed.');

export function viewLost(view: string, line: string): string {
  return `<div class="sc"><div class="edge"></div><div class="at pg"><div class="tl3"><p class="wempty lost" role="alert">${esc(line)}</p></div></div>${view === 'home' ? '' : top(whatOf(view) === 'chat' ? 'Chat' : '', '', '')}</div>`;
}
