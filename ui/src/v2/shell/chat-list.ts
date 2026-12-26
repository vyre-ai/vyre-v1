// The person's chats, newest first: what "Chats" on Home and the search before typing show, on the computer and the phone.
import { knownName } from "../faces/shapes.ts";

export interface ChatRow { id: string; title: string; at: number; agents: string[]; people: string[]; projectId?: string }

/** The name the server gives a chat nobody named. */
const UNNAMED = "New chat";

const GROUPS = ["starred", "today", "yesterday", "earlier", "archived"] as const;

/** chat.recent's groups as one list, newest first. */
export function chatRows(answer: unknown): ChatRow[] {
  const a = (answer ?? {}) as Record<string, unknown>;
  const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return GROUPS.flatMap((g) => (Array.isArray(a[g]) ? (a[g] as Record<string, unknown>[]) : []))
    .map((r): ChatRow => ({ id: String(r["threadId"] ?? ""), title: String(r["title"] || UNNAMED), at: Number(r["lastAt"] ?? 0), agents: words(r["agents"]), people: words(r["people"]), ...(r["projectId"] ? { projectId: String(r["projectId"]) } : {}) }))
    .filter((r) => r.id)
    .sort((x, y) => y.at - x.at);
}

/** Each chat with the name a person knows it by (else who is in it), narrowed to the words typed. */
export function namedChats(rows: readonly ChatRow[], people: Readonly<Record<string, string>>, q: string): Array<{ id: string; title: string; at: number }> {
  const n = q.trim().toLowerCase();
  return rows
    .map((r) => {
      const who = [...r.agents.map((id) => knownName(id)), ...r.people.map((id) => people[id])].filter(Boolean).join(", ");
      return { id: r.id, title: r.title === UNNAMED && who ? who : r.title, at: r.at };
    })
    .filter((c) => !n || c.title.toLowerCase().includes(n));
}
