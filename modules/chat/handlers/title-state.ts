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

/** A person renamed the chat: this title is theirs for good. */
export function markRenamed(ctx: ChatCtx, threadId: string): void {
  ensureTitleState(ctx.db);
  ctx.db.run(
    'INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, \'user\', 0, 0, ?) ON CONFLICT("thread") DO UPDATE SET "source" = \'user\', "at" = excluded."at"',
    threadId,
    ctx.now(),
  );
}

/** A new talk has no topic yet: the chat is named for its agent alone again, until chat.title_make names it from what is said below the line. A name a person typed stays. Answers the name that was taken off, null when there was none. */
export function dropName(ctx: ChatCtx, threadId: string, agentName: string): string | null {
  ensureTitleState(ctx.db);
  if (ctx.db.all('SELECT 1 FROM "chat_title_state" WHERE "thread" = ? AND "source" = ?', threadId, "user").length > 0) return null;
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
