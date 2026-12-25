// The phone's search with the person's chats in it: all of them from "Chats", else the latest few before anything is typed.
import type { SurfaceCtx } from '../surface.ts';
import { namedChats, type ChatRow } from '../shell/chat-list.ts';
import { dayOf } from '../shell/old-work.ts';
import type { FindResult, Found } from './types.ts';

/** How many chats search shows before anything is typed. */
const LATEST = 5;

export interface Chats { rows: ChatRow[]; people: Record<string, string> }

export async function readChats(data: SurfaceCtx['data'], only: boolean): Promise<Chats> {
  const rows = data.get('phone.chats', {}) as Promise<ChatRow[] | null>;
  // a plain search still works when the chats cannot be read; the Chats screen says that it failed
  const [got, people] = await Promise.all([only ? rows : rows.catch(() => null), data.get('phone.people', {}).catch(() => null)]);
  return { rows: got ?? [], people: (people ?? {}) as Record<string, string> };
}

export async function findPage(data: SurfaceCtx['data'], chats: Chats, q: string, only: boolean, now: number): Promise<FindResult> {
  const items = (n: number): Found[] => namedChats(chats.rows, chats.people, only ? q : '').slice(0, n).map((c) => ({ t: c.title, r: dayOf(c.at, now), open: { kind: 'chat', id: c.id } }));
  const group = (n: number): FindResult['groups'] => (items(n).length ? [{ kind: 'Chats', items: items(n) }] : []);
  if (only) return { q, chats: true, groups: group(Infinity) };
  const found = (await data.get('phone.find', { q })) as FindResult;
  return q.trim() ? found : { ...found, groups: [...group(LATEST), ...found.groups] };
}
