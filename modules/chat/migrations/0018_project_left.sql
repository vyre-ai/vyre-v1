-- The projects a chat was in before: what was said there stays in the chat when it moves out, so a chat that was once in a closed project is not one person alone (host/src/daemon/chat-door.ts aloneInOf).
-- Kept by the table itself, so no way of moving a chat can forget it. A move from before this was kept is not known.
CREATE TABLE IF NOT EXISTS "chat_project_left" ("thread" TEXT NOT NULL, "projectId" TEXT NOT NULL, PRIMARY KEY ("thread", "projectId"));
CREATE TRIGGER IF NOT EXISTS "chat_project_left_keep" AFTER UPDATE OF "projectId" ON "chat_thread" WHEN old."projectId" IS NOT NULL AND new."projectId" IS NOT old."projectId" BEGIN INSERT OR IGNORE INTO "chat_project_left" ("thread", "projectId") VALUES (old."id", old."projectId"); END;
