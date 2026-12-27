// Mail conversations in what an agent gets in a chat that others read (invoke.ts, noterOf). A list, a search and the look from an email thread to its conversation all show who wrote and the newest words,
// and the door has no owner for a conversation: so each one is asked for, and stays only when everybody in the chat may open it. The newest words are left out always: they can be of one mail that is closed.

type Line = Record<string, unknown>;
const isLine = (v: unknown): v is Line => typeof v === "object" && v !== null && !Array.isArray(v);
const isConversation = (v: unknown): v is string => typeof v === "string" && /^cnv_[a-z0-9]+$/.test(v);
/** The conversation a line is, points to, or is about. */
const ofLine = (v: Line): string | undefined => [v["id"], v["conversationId"], isLine(v["conversation"]) ? v["conversation"]["id"] : undefined].find(isConversation);
/** Asked for at once. A list can hold hundreds, and each is asked for as every person in the chat. */
const AT_ONCE = 8;

export interface MailLeft {
  /** Null: the answer is one conversation, and that is not there for this chat. */
  answer: unknown;
  cut: boolean;
}
/** How many of the newest lines of a conversation are looked at to know whose words its newest ones are. */
export const NEWEST = 50;
/** Was this conversation found by words the chat does not get to see? The newest words are left out there, and with them why it was found: that would say a guess was right. */
export function hitUnseen(input: unknown, row: Line): boolean {
  const asked = isLine(input) ? input["query"] : undefined;
  if (typeof asked !== "string" || asked.trim() === "" || !isConversation(row["id"])) return false;
  const q = asked.trim().toLowerCase();
  return !["displayName", "address"].some((k) => typeof row[k] === "string" && row[k].toLowerCase().includes(q));
}
/** Undefined: no mail conversation in it. `opens`: may everybody in the chat open this one? `tells`: does it being found tell of a closed mail? A throw is passed on, so nothing is shown. */
export async function mailForAll(
  answer: unknown,
  opens: (conversationId: string) => Promise<boolean>,
  tells: (row: Line) => Promise<boolean>,
): Promise<MailLeft | undefined> {
  const found = new Map<string, Line>();
  const look = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(look);
    if (!isLine(v)) return;
    const id = ofLine(v);
    if (id !== undefined && (!found.has(id) || v["id"] === id)) found.set(id, v);
    Object.values(v).forEach(look);
  };
  look(answer);
  if (found.size === 0) return undefined;
  const all = [...found];
  const shut = new Set<string>();
  for (let at = 0; at < all.length; at += AT_ONCE)
    await Promise.all(all.slice(at, at + AT_ONCE).map(async ([id, row]) => ((await opens(id)) && !(await tells(row))) || shut.add(id)));
  const closed = (v: unknown): boolean => isLine(v) && shut.has(ofLine(v) ?? "");
  if (closed(answer)) return { answer: null, cut: true };
  const less = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => !closed(x)).map(less);
    if (!isLine(v)) return v;
    const { unreadCount: _unread, ...line } = v;
    if (!isConversation(v["id"])) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, closed(x) ? null : less(x)]));
    return { ...line, ...("lastPreview" in line ? { lastPreview: "" } : {}) };
  };
  return { answer: less(answer), cut: shut.size > 0 };
}
/** From an email thread to its conversation: the subject is of the whole thread, whoever may open which mail of it. Nothing found is an empty answer there, so a closed one is too. */
export const LOOKS_UP_MAIL = "inbox.thread_conversation";
export function lookedUp(answer: unknown): unknown {
  if (!isLine(answer)) return {};
  const { subject: _subject, ...rest } = answer;
  return rest;
}
/** The list of email threads. A subject, the people and a found word can be of one closed mail, so a thread stays only when all its mail is open to everybody in the chat. Text messages go by their conversation. */
export const LISTS_THREADS = "inbox.list_by_thread";
export async function threadsForAll(answer: unknown, closed: (threadId: string) => Promise<boolean>): Promise<{ answer: unknown; cut: boolean }> {
  if (!isLine(answer) || !Array.isArray(answer["threads"])) return { answer, cut: false };
  const rows = answer["threads"] as unknown[];
  const kept: unknown[] = [];
  for (let at = 0; at < rows.length; at += AT_ONCE) {
    const some = rows.slice(at, at + AT_ONCE);
    const shut = await Promise.all(some.map(async (r) => isLine(r) && r["channel"] !== "sms" && (typeof r["threadId"] !== "string" || (await closed(r["threadId"])))));
    kept.push(...some.filter((_, i) => !shut[i]));
  }
  return { answer: { ...answer, threads: kept }, cut: kept.length < rows.length };
}
