// Talk to, Message and Add a goal on the phone: the screen that stands while your chat with that agent or person, or a project's main chat, is found. The chat takes its place, so Back goes to where the press was.
import type { SurfaceCtx } from '../surface.ts';
import { troubleOf } from '../room/again.ts';
import { openHit } from './send.ts';
import { top } from './threads.ts';
import { shape } from '../shape.ts';

export function viewTalk(note: string): string {
  const wait = note ? '' : `<p class="wempty" role="status">Opening the chat...</p>${shape('rows', 4)}`;
  return `<div class="sc"><div class="edge"></div><div class="at pg"><div class="tl3">${wait}</div></div>${top('Chat', '', '')}</div>`;
}

export interface TalkHost {
  ctx(): SurfaceCtx;
  /** False once the person has gone somewhere else. */
  still(): boolean;
  failed(why: string): void;
}

/** The screen's id says who: "agent:<id>", "person:<id>", or "project:<id>" for a goal to begin in its main chat. Throws when the line is down, so that the page tries again. */
export async function openTalk(h: TalkHost): Promise<void> {
  const ctx = h.ctx();
  const [kind = '', id = ''] = (ctx.id ?? '').split(':');
  const chatOnly: SurfaceCtx = { ...ctx, onOpen: (t) => void (h.still() && ctx.onOpen({ ...t, swap: true })) };
  let down: unknown = null;
  const failed = (_words: string, why: string, cause: unknown): void => {
    if (troubleOf(cause) !== null) down = cause;
    else if (h.still()) h.failed(why);
  };
  await openHit({ ctx: () => chatOnly, view: () => 'talk', failed }, { kind, id });
  if (down) throw down;
}
