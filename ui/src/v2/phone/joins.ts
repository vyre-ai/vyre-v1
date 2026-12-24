// An app asking to join, on the phone: read while the server says this person is waiting for one, and put with the other questions.
import type { SurfaceCtx } from '../surface.ts';
import type { AskFull, Asks } from './types.ts';

/** The questions with the apps asking to join in front. Safe to apply to its own result. */
export function withJoins(asks: Asks | null, joins: AskFull[]): Asks | null {
  if (!asks) return asks;
  const own = asks.asks.filter((a) => a.open?.kind !== 'link');
  return { asks: [...joins, ...own], total: asks.total - (asks.asks.length - own.length) + joins.length };
}

export function listenForJoins(ctx: () => SurfaceCtx, changed: () => void): { asks(): AskFull[]; start(): void; stop(): void } {
  let joins: AskFull[] = [];
  let cancel: () => void = () => undefined;
  let stopped = false;
  const read = async (): Promise<void> => {
    cancel();
    // a read that fails leaves what is shown; coming back to the screen reads again
    const w = await ctx().data.get('phone.waiting', {}).then((x) => x as { listening: boolean; asks: AskFull[] }, () => null);
    if (!w || stopped) return;
    if (w.asks.map((a) => a.id).join() !== joins.map((a) => a.id).join()) {
      joins = w.asks;
      changed();
    }
    cancel();
    if (w.listening) cancel = ctx().later(5000, () => void read());
  };
  return { asks: () => joins, start: () => { stopped = false; void read(); }, stop: () => { stopped = true; cancel(); } };
}
