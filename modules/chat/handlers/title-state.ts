// What the chat module remembers about how a chat got its name: made by Vyre from the first real request ("auto", thin when that request was a few words, remade once), given by a person ("user"), or waiting for one because a new talk began ("talk").
import { ensure } from "../projections.ts";
import type { ChatCtx, Db } from "../projections.ts";
import { touch } from "./load.ts";

/** The longest name a main chat takes from its agent. */
export const MAX_TITLE = 80;

const TABLE =
  'CREATE TABLE IF NOT EXISTS "chat_title_state" ("thread" TEXT PRIMARY KEY, "source" TEXT NOT NULL, "thin" INTEGER NOT NULL DEFAULT 0, "remade" INTEGER NOT NULL DEFAULT 0, "at" INTEGER NOT NULL)';
const ready = new WeakSet<object>();
export function ensureTitleState(db: Db): void {
  ensure(db);
  if (ready.has(db)) return;
  db.run(TABLE);
  ready.add(db);
}

// The name a chat had before an agent renamed it, kept until a person names it again: the card that asks to delete or leave the chat says it, so a new name can not pass it off as another chat.
const BEFORE = 'CREATE TABLE IF NOT EXISTS "chat_name_before_agent" ("thread" TEXT PRIMARY KEY, "title" TEXT NOT NULL)';
const beforeReady = new WeakSet<object>();
function ensureBefore(db: Db): void {
  ensure(db);
  if (beforeReady.has(db)) return;
  db.run(BEFORE);
  beforeReady.add(db);
}

/** The first name kept stays, whatever an agent renames it to afterwards. An empty name means it had none. */
export function keepNameBeforeAgent(db: Db, threadId: string, title: string): void {
  ensureBefore(db);
  db.run('INSERT INTO "chat_name_before_agent" ("thread", "title") VALUES (?, ?) ON CONFLICT ("thread") DO NOTHING', threadId, title);
}

/** With `only`, the kept name goes only when it is that one (its words were deleted). */
export function forgetNameBeforeAgent(db: Db, threadId: string, only?: string): void {
  ensureBefore(db);
  db.run('DELETE FROM "chat_name_before_agent" WHERE "thread" = ? AND "title" = coalesce(?, "title")', threadId, only ?? null);
}

export function nameBeforeAgent(db: Db, threadId: string): string | undefined {
  ensureBefore(db);
  return (db.all('SELECT "title" FROM "chat_name_before_agent" WHERE "thread" = ?', threadId)[0] as { title: string } | undefined)?.title;
}

/** A person renamed the chat: no made name replaces it. In a main chat it lasts until the next talk begins (dropName). */
export function markRenamed(ctx: ChatCtx, threadId: string): void {
  ensureTitleState(ctx.db);
  ctx.db.run(
    'INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, \'user\', 0, 0, ?) ON CONFLICT("thread") DO UPDATE SET "source" = \'user\', "at" = excluded."at"',
    threadId,
    ctx.now(),
  );
}

/** A new talk has no topic yet: the chat is named for its agent alone again, until chat.title_make names it from what is said below the line. A name a person typed goes too: it named the talk above. Answers the name that was taken off, null when there was none. */
export function dropName(ctx: ChatCtx, threadId: string, agentName: string): string | null {
  ensureTitleState(ctx.db);
  const old = String((ctx.db.all("SELECT title FROM chat_thread WHERE id = ?", threadId)[0] as { title: string | null } | undefined)?.title ?? "").trim();
  touch(ctx, threadId, "title = ?", agentName.slice(0, MAX_TITLE));
  ctx.db.run(
    'INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, ?, 0, 0, ?) ON CONFLICT("thread") DO UPDATE SET "source" = excluded."source", "thin" = 0, "remade" = 0, "at" = excluded."at"',
    threadId,
    "talk",
    ctx.now(),
  );
  ctx.emit("thread.updated", threadId, { threadId, fields: ["title"] });
  return old === "" || old === agentName.slice(0, MAX_TITLE).trim() ? null : old;
}
