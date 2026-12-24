// Talk to and Message on the phone: the screen that stands while your chat with that agent or person is found. The chat takes its place, so Back goes to where the press was.
import type { SurfaceCtx } from '../surface.ts';
import { openHit } from './send.ts';
import { top } from './threads.ts';

export function viewTalk(note: string): string {
  return `<div class="sc"><div class="edge"></div><div class="at pg"><div class="tl3">${note ? '' : '<p class="wempty" role="status">Opening the chat…</p>'}</div></div>${top('Chat', '', '')}</div>`;
}

export interface TalkHost {
  ctx(): SurfaceCtx;
  /** False once the person has gone somewhere else. */
  still(): boolean;
  failed(why: string): void;
}

/** The screen's id says who: "agent:<id>" or "person:<id>". */
export async function openTalk(h: TalkHost): Promise<void> {
  const ctx = h.ctx();
  const [kind = '', id = ''] = (ctx.id ?? '').split(':');
  const chatOnly: SurfaceCtx = { ...ctx, onOpen: (t) => void (h.still() && ctx.onOpen({ ...t, swap: true })) };
  await openHit({ ctx: () => chatOnly, view: () => 'talk', failed: (_words, why) => void (h.still() && h.failed(why)) }, { kind, id });
}
