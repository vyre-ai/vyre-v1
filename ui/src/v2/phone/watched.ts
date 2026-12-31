// One catch for every press on the phone: what the server refuses is said on the screen, so no button fails in silence.
import type { SurfaceCtx } from '../surface.ts';

/** These say so where the person pressed, with their own words. */
const OWN_LINE = new Set(['phone.askAside', 'phone.reply', 'phone.approve', 'phone.decide', 'phone.reject', 'phone.rejectWork', 'phone.retry', 'phone.goalStart', 'phone.goalExtend', 'phone.goalClose', 'phone.say', 'phone.homeSay', 'phone.mailSend', 'phone.textSend', 'phone.chatMain', 'phone.chatStart']);

export const NOT_DONE = 'That did not work. Nothing was changed.';

export function watched(ctx: SurfaceCtx, refused: (why: string) => void): SurfaceCtx {
  const data = Object.create(ctx.data) as SurfaceCtx['data'];
  data.act = (name, input) => {
    const sent = ctx.data.act(name, input);
    if (!OWN_LINE.has(name)) sent.catch((e: unknown) => refused((e as { sentence?: string }).sentence ?? NOT_DONE));
    return sent;
  };
  return { ...ctx, data };
}
