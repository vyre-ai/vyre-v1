// The phone's search with the person's chats in it: all of them from "Chats", else the latest few before anything is typed.
import type { SurfaceCtx } from '../surface.ts';
import { chatLines, namedChats, type ChatLine, type ChatRow, type OldChat } from '../shell/chat-list.ts';
import { dayOf } from '../shell/old-work.ts';
import type { FindResult, Found } from './types.ts';
import { marked } from './archive.ts';

/** How many chats search shows before anything is typed. */
const LATEST = 5;

export interface Chats { /** rows archived or brought back on this screen since they were read */ marks?: Record<string, ChatRow>; rows: ChatRow[]; people: Record<string, string>; old?: OldChat[]; oldFailed?: boolean }

export async function readChats(data: SurfaceCtx['data'], only: boolean): Promise<Chats> {
  const rows = data.get('phone.chats', {}) as Promise<ChatRow[] | null>;
  // a plain search still works when the chats cannot be read; the Chats screen says that it failed
  /* moved chats not gone on with yet: only the Chats screen lists them; when they cannot be read the others still show */
  const moved = only ? (data.get('phone.old_chats', {}) as Promise<OldChat[] | null>).catch(() => "failed" as const) : null;
  const [got, people, old] = await Promise.all([only ? rows : rows.catch(() => null), data.get('phone.people', {}).catch(() => null), moved]);
  return { rows: got ?? [], people: (people ?? {}) as Record<string, string>, old: old === "failed" ? [] : old ?? [], oldFailed: old === "failed" };
}

/** Each agent's one chat with its other chats under it, where the newest of them would stand. */
function underAgents(lines: ChatLine[], rows: readonly ChatRow[]): Array<ChatLine & { under?: true }> {
  /* the agent's one chat carries the agent's name and nothing else */
  const mains = new Map(lines.flatMap((c): Array<[string, string]> => (c.with && !c.from && rows.some((r) => r.id === c.id && r.title === c.with!.name) ? [[c.with.id, c.id]] : [])));
  /* a line about the talk before carries no agent of its own: it stays with its chat */
  const agentOfLine = new Map(lines.flatMap((c): Array<[string, string]> => (c.with && mains.has(c.with.id) ? [[c.id, c.with.id]] : [])));
  const done = new Set<string>();
  return lines.flatMap((c) => {
    const agent = agentOfLine.get(c.id);
    if (!agent) return [c];
    if (done.has(agent)) return [];
    done.add(agent);
    const main = mains.get(agent)!;
    const own = lines.filter((l) => agentOfLine.get(l.id) === agent);
    return [...own.filter((l) => l.id === main), ...own.filter((l) => l.id !== main).map((l) => (l.from ? l : { ...l, under: true as const }))];
  });
}

/** A row of the list, and whether it has been put away. */
type Row = ChatRow & { archived?: true | undefined };

export async function findPage(data: SurfaceCtx['data'], chats: Chats, q: string, only: boolean, now: number): Promise<FindResult> {
  const all: Row[] = marked(chats.rows, chats.marks);
  const rows = all.filter((r) => !r.archived);
  const flat: ChatLine[] = only ? chatLines(rows, chats.people, q) : namedChats(rows, chats.people, '');
  const lines = only && !q.trim() ? underAgents(flat, rows) : flat;
  const found_ = (c: ChatLine & { under?: true }): Found => ({ t: c.title, r: [c.with && !c.under && c.with.name !== c.title ? c.with.name : '', dayOf(c.at, now)].filter(Boolean).join(' \u00b7 '), ...(c.with && !c.from && !c.under ? { face: c.with.id } : {}), ...(c.under ? { under: true as const } : {}), ...(c.from ? { before: true } : {}), ...(c.unread ? { unread: true } : {}), open: { kind: 'chat', id: c.id, ...(c.from ? { at: c.from } : {}) } });
  /* a project's main chat is always there, and a line about the talk before is not a chat of its own */
  const keyed = (c: ChatLine): Found => ({ ...found_(c), ...(only && !c.from && !rows.find((r) => r.id === c.id)?.mainOf ? { key: c.id } : {}) });
  const items = (n: number): Found[] => lines.slice(0, n).map(keyed);
  const group = (n: number): FindResult['groups'] => (items(n).length ? [{ kind: 'Chats', items: items(n) }] : []);
  const away = all.filter((r) => r.archived).map(({ archived: _, ...r }) => r);
  const gone = chatLines(away, chats.people, q).filter((c, i, list) => !c.from && list.findIndex((x) => x.id === c.id && !x.from) === i).map((c) => ({ ...found_(c), key: c.id }));
  if (only) {
    const n = q.trim().toLowerCase();
    const moved: Found[] = (chats.old ?? []).filter((c) => c.title.toLowerCase().includes(n)).map((c) => ({ t: c.title, r: dayOf(c.at, now), open: { kind: 'imported', id: c.id } }));
    return { q, chats: true, groups: [...group(Infinity), ...(moved.length ? [{ kind: 'Imported', items: moved }] : [])], ...(gone.length ? { archived: gone } : {}), ...(chats.oldFailed ? { note: 'Imported chats could not be read.' } : {}) };
  }
  const found = (await data.get('phone.find', { q })) as FindResult;
  return q.trim() ? found : { ...found, groups: [...group(LATEST), ...found.groups] };
}
