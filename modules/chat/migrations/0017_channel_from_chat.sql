-- A channel made from a private chat used to hang under that chat. Whoever opened the channel was then asked for the chat above it, so nobody could open it. It stands on its own now.
-- The channel still is no freer than the chat it came from (chat_level_from), read live as before.
INSERT OR IGNORE INTO "chat_level_from" ("thread", "origin") SELECT "id", "parentThreadId" FROM "chat_thread" WHERE "kind" = 'channel' AND "parentThreadId" IS NOT NULL;
UPDATE "chat_thread" SET "parentThreadId" = NULL WHERE "kind" = 'channel' AND "parentThreadId" IS NOT NULL;
