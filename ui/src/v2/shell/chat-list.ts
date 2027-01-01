// The person's chats, newest first: what "Chats" on Home and the search before typing show, on the computer and the phone.
import { knownName } from "../faces/shapes.ts";

/** The talk before the one of now in an agent's one chat: its name, the message it began at, and when it was last spoken in. */
export interface Before { title: string; messageId: string; at: number }

export interface ChatRow { id: string; title: string; at: number; agents: string[]; people: string[]; projectId?: string; /** The project this is the main chat of. */ mainOf?: string; /** The goal whose own chat this is. */ goalId?: string; before?: Before; /** Something in it, or in its replies, is not read yet. */ unread?: boolean; /** The person put it away: it is listed apart, under "Archived". */ archived?: true; /** A channel is archived for everyone, so its row offers no Archive. */ channel?: true }

/** The name the server gives a chat nobody named. */
const UNNAMED = "New chat";

const GROUPS = ["starred", "today", "yesterday", "earlier", "archived"] as const;

/** chat.recent's groups as one list, newest first. */
export function chatRows(answer: unknown): ChatRow[] {
  const a = (answer ?? {}) as Record<string, unknown>;
  const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return GROUPS.flatMap((g) => (Array.isArray(a[g]) ? (a[g] as Record<string, unknown>[]) : []).map((r): Record<string, unknown> => ({ ...r, archived: g === "archived" })))
    .map((r): ChatRow => ({ ...(r["archived"] ? { archived: true } : {}), ...(r["kind"] === "channel" ? { channel: true } : {}), id: String(r["threadId"] ?? ""), title: String(r["title"] || UNNAMED), at: Number(r["lastAt"] ?? 0), agents: words(r["agents"]), people: words(r["people"]), ...(r["projectId"] ? { projectId: String(r["projectId"]) } : {}), ...(r["projectId"] && r["kind"] === "channel" ? { mainOf: String(r["projectId"]) } : {}), ...(r["goalId"] ? { goalId: String(r["goalId"]) } : {}), ...(r["before"] ? { before: r["before"] as Before } : {}), ...(Number(r["unread"]) > 0 || Number(r["repliesUnread"]) > 0 ? { unread: true } : {}) }))
    .filter((r) => r.id)
    .sort((x, y) => y.at - x.at);
}

/** A chat brought over from another tool that nobody has gone on with yet (chat.recent does not have it). */
export interface OldChat { id: string; title: string; at: number; snippet?: string; messageId?: string; messageAt?: number }

/** Every page of sessions.list as one list; the continued and the put away are left out. `only` goes with every page: the project they are asked for. */
export async function oldChats(first: unknown, call?: (cap: string, input: unknown) => Promise<unknown>, only: { projectId?: string } = {}): Promise<OldChat[]> {
  const out: OldChat[] = [];
  let page = (first ?? {}) as Record<string, unknown>;
  for (let n = 0; n < 20; n++) {
    for (const r of (Array.isArray(page["sessions"]) ? page["sessions"] : []) as Record<string, unknown>[]) {
      if (r["continuedThreadId"] || r["archived"] || !r["conversationId"]) continue;
      out.push({
        id: String(r["conversationId"]),
        title: String(r["title"]),
        at: Number(r["startedAt"] ?? r["importedAt"] ?? 0),
        ...(typeof r["snippet"] === "string" && r["snippet"] ? { snippet: r["snippet"] } : {}),
        ...(typeof r["messageId"] === "string" && r["messageId"] ? { messageId: r["messageId"] } : {}),
        ...(typeof r["messageAt"] === "number" ? { messageAt: r["messageAt"] } : {}),
      });
    }
    if (!page["next"] || !call) break;
    page = (await call("sessions.list", { ...only, limit: 100, cursor: page["next"] })) as Record<string, unknown>;
  }
  /* one move gives them all nearly one moving time, which the server sorts by: here the day shown decides */
  return out.sort((x, y) => y.at - x.at);
}

/** The one agent a chat is with: its row keeps their face and name, whatever the chat is called. A project's chat is the project's. */
export interface With { id: string; name: string }
function withOne(r: ChatRow): With | undefined {
  const id = !r.projectId && r.agents.length === 1 ? r.agents[0] : undefined;
  const name = id ? knownName(id) : undefined;
  return id && name ? { id, name } : undefined;
}

/** Each chat with the name a person knows it by (else who is in it), narrowed to the words typed. The archived ones are left out, or with `archived` they are the only ones. */
export function namedChats(rows: readonly ChatRow[], people: Readonly<Record<string, string>>, q: string, archived = false): Array<{ id: string; title: string; at: number; mainOf?: string; before?: Before; unread?: boolean; with?: With; channel?: true }> {
  const n = q.trim().toLowerCase();
  return rows
    .filter((r) => !!r.archived === archived)
    .map((r) => {
      const who = [...r.agents.map((id) => knownName(id)), ...r.people.map((id) => people[id])].filter(Boolean).join(", ");
      const one = withOne(r);
      return { ...(one ? { with: one } : {}), id: r.id, title: r.title === UNNAMED && who ? who : r.title, at: r.at, ...(r.mainOf ? { mainOf: r.mainOf } : {}), ...(r.before ? { before: r.before } : {}), ...(r.unread ? { unread: true } : {}), ...(r.channel ? { channel: true as const } : {}) };
    })
    .filter((c) => !n || c.title.toLowerCase().includes(n));
}

/** One line of "Chats": a chat, or under it the talk before the one of now, which opens at its first message. */
export interface ChatLine { id: string; title: string; at: number; mainOf?: string; from?: string; unread?: boolean; with?: With; channel?: true }

/** The lines of "Chats", narrowed to the words typed: each line is found by its own name. */
export function chatLines(rows: readonly ChatRow[], people: Readonly<Record<string, string>>, q: string): ChatLine[] {
  const n = q.trim().toLowerCase();
  return namedChats(rows, people, "").flatMap(({ before, ...c }): ChatLine[] => [
    ...(c.title.toLowerCase().includes(n) ? [c] : []),
    ...(before?.title.toLowerCase().includes(n) ? [{ id: c.id, title: `Before: ${before.title}`, at: before.at, from: before.messageId }] : []),
  ]);
}
