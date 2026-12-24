// What a guest's list shows, from chats.sidebar: the channels and chats they are in, each once.
import { parseV2Path, plainPart } from "./path.ts";

export interface GuestRow {
  threadId: string;
  title: string;
  unread: number;
  channel: boolean;
}

const SECTIONS = ["pinned", "channels", "chats"] as const;
type Obj = Record<string, unknown>;
const rec = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

export function guestRows(answer: unknown): GuestRow[] {
  const out = new Map<string, GuestRow>();
  for (const section of SECTIONS) {
    const rows = rec(rec(answer)[section])["rows"];
    for (const raw of Array.isArray(rows) ? rows : []) {
      const r = rec(raw);
      const threadId = typeof r["threadId"] === "string" ? r["threadId"] : "";
      if (!threadId || out.has(threadId)) continue;
      out.set(threadId, { threadId, title: typeof r["title"] === "string" ? r["title"] : "", unread: Number(r["unread"]) || 0, channel: r["kind"] === "channel" });
    }
  }
  return [...out.values()];
}

/** The whole list: the server gives each section in pages, and a guest has no other way to the rest. */
export async function readGuestRows(call: (cap: string, input: Record<string, unknown>) => Promise<unknown>): Promise<GuestRow[]> {
  const first = rec(await call("chats.sidebar", {}));
  const all: Obj = {};
  for (const section of SECTIONS) {
    let page = rec(first[section]);
    const rows = [...(Array.isArray(page["rows"]) ? page["rows"] : [])];
    const seen = new Set<unknown>();
    while (typeof page["next"] === "string" && !seen.has(page["next"])) {
      seen.add(page["next"]);
      page = rec(rec(await call("chats.sidebar", { more: { section, after: page["next"], limit: 100 } }))[section]);
      if (Array.isArray(page["rows"])) rows.push(...page["rows"]);
    }
    all[section] = { rows };
  }
  return guestRows(all);
}

/** The chat that stands open beside the list when none was picked: the first one, and then that one for as long as it is listed. A new chat that comes first never pushes away what somebody is writing. */
export const standing = (rows: readonly GuestRow[], was: string | null): string | null => (rows.some((r) => r.threadId === was) ? was : (rows[0]?.threadId ?? null));

/** What an address means for a guest: a chat, their list, or something that is not theirs (a record, a page of the Space). The last is said, never answered with another chat. */
export function guestAt(pathname: string): { chat: string | null; notHere: boolean } {
  const { place, name } = parseV2Path(pathname);
  const chat = place?.startsWith("c/") ? plainPart(place.slice(2)) : null;
  return { chat, notHere: chat === null && (place !== null || name !== null) };
}
