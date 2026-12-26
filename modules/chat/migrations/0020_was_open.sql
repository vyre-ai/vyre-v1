-- The erased channels that everybody in the company could read at the end (handlers/purge.ts). The new chat of a project is as open as the one it lost. Only the id, nothing of the chat.
-- No row means closed, or erased before this was kept.
CREATE TABLE IF NOT EXISTS "chat_was_open" ("channelId" TEXT PRIMARY KEY);
