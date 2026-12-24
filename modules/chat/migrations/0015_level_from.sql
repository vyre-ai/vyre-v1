-- The chat a chat was started from, when an agent started it for work it gave out (design part 28). Its level follows that chat, read live. When a person picks a level in the chat itself, own is 1: the level no longer follows, and what was read in the first chat still counts.
-- A table of its own and not a column of the chat: the row names a chat that not everybody in the new chat may know of, so it is never sent to a screen.
CREATE TABLE IF NOT EXISTS "chat_level_from" ("thread" TEXT NOT NULL PRIMARY KEY, "origin" TEXT NOT NULL, "own" INTEGER NOT NULL DEFAULT 0);
