// The names a main chat had before it took its agent's name (29 Dec 2026). Nothing a person had is lost: search finds the chat by such a name, and the next line between two talks carries it.
// Kept for the one person whose main chat it was, so somebody added later never reads it.
import { titleFromRequest } from "../../../lib/chat-name.ts";
import { ensure } from "../projections.ts";
import type { Db } from "../projections.ts";

const TABLE =
  'CREATE TABLE IF NOT EXISTS "chat_former_name" ("thread" TEXT NOT NULL, "person" TEXT NOT NULL, "title" TEXT NOT NULL, "at" INTEGER NOT NULL, "lined" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("thread", "person", "title"))';
const ready = new WeakSet<object>();
function ensureFormer(db: Db): void {
  ensure(db);
  if (ready.has(db)) return;
  db.run(TABLE);
  ready.add(db);
}

export function keepName(db: Db, thread: string, person: string, title: string, at: number): void {
  ensureFormer(db);
  // a name that repeats words somebody has since deleted or edited is not kept: those words must not come back
  const gone = db.all(
    `SELECT body FROM chat_message WHERE thread = ? AND author LIKE 'usr_%' AND kind = 'text' AND deleted_at IS NOT NULL
     UNION ALL SELECT p.body FROM chat_message_past p JOIN chat_message m ON m.id = p.message WHERE m.thread = ?`,
    thread,
    thread,
  ) as Array<{ body: string }>;
  if (gone.some((m) => titleFromRequest(m.body) === title)) return;
  db.run('INSERT INTO "chat_former_name" ("thread", "person", "title", "at") VALUES (?, ?, ?, ?) ON CONFLICT ("thread", "person", "title") DO NOTHING', thread, person, title, at);
}

/** The newest kept name, when no line carries it yet: it is marked as carried. Null otherwise. */
export function takeNameForLine(db: Db, thread: string, person: string): string | null {
  ensureFormer(db);
  const row = db.all('SELECT "title", "lined" FROM "chat_former_name" WHERE "thread" = ? AND "person" = ? ORDER BY "at" DESC, rowid DESC LIMIT 1', thread, person)[0] as { title: string; lined: number } | undefined;
  if (!row || row.lined) return null;
  db.run('UPDATE "chat_former_name" SET "lined" = 1 WHERE "thread" = ? AND "person" = ? AND "title" = ?', thread, person, row.title);
  return row.title;
}

/** Words that were deleted or edited must not stay on as a name. */
export function dropKeptName(db: Db, thread: string, title: string): void {
  ensureFormer(db);
  db.run('DELETE FROM "chat_former_name" WHERE "thread" = ? AND "title" = ?', thread, title);
}

/** Of these chats, those the person knew by a name holding every word, with that name. A name a line carries is found there, so it is not listed here. The words come lower cased. */
export function chatsOnceNamed(db: Db, person: string, threads: ReadonlySet<string>, words: readonly string[]): Map<string, string> {
  ensureFormer(db);
  const rows = db.all('SELECT "thread", "title" FROM "chat_former_name" WHERE "person" = ? AND "lined" = 0 ORDER BY "at"', person) as Array<{ thread: string; title: string }>;
  return new Map(rows.filter((r) => threads.has(r.thread) && words.every((w) => r.title.toLowerCase().includes(w))).map((r) => [r.thread, r.title]));
}
