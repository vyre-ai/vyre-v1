// The phone's search with the person's chats in it: all of them from "Chats", else the latest few before anything is typed.
import type { SurfaceCtx } from '../surface.ts';
import { chatLines, namedChats, type ChatLine, type ChatRow, type OldChat } from '../shell/chat-list.ts';
import { dayOf } from '../shell/old-work.ts';
import type { FindResult, Found } from './types.ts';

/** How many chats search shows before anything is typed. */
const LATEST = 5;

export interface Chats { rows: ChatRow[]; people: Record<string, string>; old?: OldChat[]; oldFailed?: boolean }

export async function readChats(data: SurfaceCtx['data'], only: boolean): Promise<Chats> {
  const rows = data.get('phone.chats', {}) as Promise<ChatRow[] | null>;
  // a plain search still works when the chats cannot be read; the Chats screen says that it failed
  /* moved chats not gone on with yet: only the Chats screen lists them; when they cannot be read the others still show */
  const moved = only ? (data.get('phone.old_chats', {}) as Promise<OldChat[] | null>).catch(() => "failed" as const) : null;
  const [got, people, old] = await Promise.all([only ? rows : rows.catch(() => null), data.get('phone.people', {}).catch(() => null), moved]);
  return { rows: got ?? [], people: (people ?? {}) as Record<string, string>, old: old === "failed" ? [] : old ?? [], oldFailed: old === "failed" };
}

export async function findPage(data: SurfaceCtx['data'], chats: Chats, q: string, only: boolean, now: number): Promise<FindResult> {
  const lines: ChatLine[] = only ? chatLines(chats.rows, chats.people, q) : namedChats(chats.rows, chats.people, '');
  const items = (n: number): Found[] => lines.slice(0, n).map((c) => ({ t: c.title, r: [c.with && c.with.name !== c.title ? c.with.name : '', dayOf(c.at, now)].filter(Boolean).join(' \u00b7 '), ...(c.with && !c.from ? { face: c.with.id } : {}), ...(c.from ? { before: true } : {}), ...(c.unread ? { unread: true } : {}), open: { kind: 'chat', id: c.id, ...(c.from ? { at: c.from } : {}) } }));
  const group = (n: number): FindResult['groups'] => (items(n).length ? [{ kind: 'Chats', items: items(n) }] : []);
  if (only) {
    const n = q.trim().toLowerCase();
    const moved: Found[] = (chats.old ?? []).filter((c) => c.title.toLowerCase().includes(n)).map((c) => ({ t: c.title, r: dayOf(c.at, now), open: { kind: 'imported', id: c.id } }));
    return { q, chats: true, groups: [...group(Infinity), ...(moved.length ? [{ kind: 'Imported', items: moved }] : [])], ...(chats.oldFailed ? { note: 'Imported chats could not be read.' } : {}) };
  }
  const found = (await data.get('phone.find', { q })) as FindResult;
  return q.trim() ? found : { ...found, groups: [...group(LATEST), ...found.groups] };
}
