// The time beside a name in the phone's chat, written from the live message's moment just before it is drawn.
// The phone's chat has no day markers, so a message from another day says its day too. Your own message shows no time at rest, as on the computer.
import { clockIn } from '../../../../lib/zones.ts';
import { dayLabel } from '../room/model.ts';
import type { Thread } from './types.ts';

export function saidAt(ts: number, now: number, zone: string): string {
  const day = dayLabel(ts, now, zone);
  return (day === 'Today' ? '' : day + ' ') + clockIn(ts, zone);
}

export const timed = (t: Thread, me: string, now: number, zone: string): Thread => ({
  ...t,
  messages: t.messages.map((m) => (m.k === 'm' && m.ts !== undefined && m.by !== me ? { ...m, at: saidAt(m.ts, now, zone) } : m)),
});
