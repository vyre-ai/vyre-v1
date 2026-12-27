// An earlier version could name a chat for the line of its first job, and everyone who sees the chat reads its name. Run with the repair of the old cards (projections.ts), on the words as they were before it.
// An automatic name made from a job line is taken off, so the next request names the chat again. A name a person typed stays.
import { isSmallTalk, isThin } from "../../lib/chat-name.ts";
import type { Db } from "./projections.ts";

type Row = Record<string, unknown>;
type Rows = (db: Db, sql: string, ...args: unknown[]) => Row[];

/** The chats whose automatic name came from one of these job cards. Asked before the cards are rewritten. */
export function namedForAJob(db: Db, rows: Rows, threads: Set<string>, cards: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const thread of threads) {
    const chat = rows(db, "SELECT title FROM chat_thread WHERE id = ?", thread)[0];
    const title = String(chat?.["title"] ?? "");
    const state = rows(db, 'SELECT "source", "remade" FROM "chat_title_state" WHERE "thread" = ?', thread)[0];
    if (title === "" || state?.["source"] === "user") continue;
    // lines that were moved on were said here, and may be what named it
    const said = rows(db, "SELECT id, author, body FROM chat_message WHERE thread = ? OR movedFrom = ? ORDER BY threadSeq", thread, thread).filter(
      (m) => String(m["author"]).startsWith("usr_") && !isSmallTalk(String(m["body"] ?? "")),
    );
    // a name made a second time came from the first fuller request
    const from = Number(state?.["remade"]) === 1 ? said.find((m) => !isThin(String(m["body"] ?? ""))) : said[0];
    if (/^started a helper\b/i.test(title) || (state && from && cards.has(String(from["id"])))) out.add(thread);
  }
  return out;
}

type Block = { type: string; data?: Record<string, unknown> };
type Line = { id: unknown; quoted: string; source: string; blocks: Block[] };

/** Every copy of these chats, however far down. */
function copiesDown(db: Db, rows: Rows, roots: Iterable<string>): Set<string> {
  const out = new Set<string>(roots);
  // a Set visits what is added while it is walked
  for (const source of out) for (const f of rows(db, "SELECT thread FROM chat_fork WHERE source = ?", source)) out.add(String(f["thread"]));
  return out;
}

/** The "Forked from" lines of a chat: its own, and those copied into it from the copies above. */
function linesOf(db: Db, rows: Rows, thread: string): Line[] {
  return rows(db, `SELECT id, blocks FROM chat_message WHERE thread = ? AND kind = 'system' AND blocks LIKE ?`, thread, `%"type":"fork_origin"%`).flatMap((m) => {
    const blocks = JSON.parse(String(m["blocks"])) as Block[];
    const data = blocks.find((b) => b.type === "fork_origin")?.data;
    return data ? [{ id: m["id"], quoted: String(data["title"] ?? ""), source: String(data["threadId"] ?? ""), blocks }] : [];
  });
}

/** A name a person typed on the chat a line quotes, and that the chat still has: theirs, not a job line. */
const typed = (db: Db, rows: Rows, l: Line): boolean =>
  rows(db, `SELECT 1 AS x FROM chat_thread t JOIN chat_title_state s ON s.thread = t.id WHERE t.id = ? AND t.title = ? AND s.source = 'user'`, l.source, l.quoted).length > 0;

/**
 * A copy quotes the name of the chat it came from in its first line, often in its own name too, and a copy of a copy carries both on. The first chat may be called something else by now,
 * so the old name is taken from the lines themselves: every copy of a chat that held a job card loses what they quote. Adds the copies that lose their own name to `renamed`, and answers
 * with every chat whose words changed. Run before the names are taken off.
 */
export function unquoteCopies(db: Db, rows: Rows, held: ReadonlySet<string>, renamed: Set<string>): Set<string> {
  const changed = new Set<string>();
  const all = copiesDown(db, rows, [...held, ...renamed]);
  const owns = new Map<string, Line[]>([...all].map((thread) => [thread, linesOf(db, rows, thread).filter((l) => !typed(db, rows, l))]));
  for (const [thread, lines] of owns) {
    const from = rows(db, "SELECT source FROM chat_fork WHERE thread = ?", thread)[0]?.["source"];
    const own = lines.find((l) => l.source === from);
    const title = String(rows(db, "SELECT title FROM chat_thread WHERE id = ?", thread)[0]?.["title"] ?? "");
    const byHand = rows(db, `SELECT 1 AS x FROM chat_title_state WHERE thread = ? AND source = 'user'`, thread).length > 0;
    if (own && !byHand && (title === own.quoted || title === `Fork of ${own.quoted}`.slice(0, 120))) renamed.add(thread);
    for (const l of lines) {
      for (const b of l.blocks) if (b.type === "fork_origin") b.data = { ...b.data, title: "another chat" };
      db.run("UPDATE chat_message SET body = ?, blocks = ?, version = version + 1 WHERE id = ?", "Forked from another chat", JSON.stringify(l.blocks), l.id);
      changed.add(thread);
    }
  }
  return changed;
}
