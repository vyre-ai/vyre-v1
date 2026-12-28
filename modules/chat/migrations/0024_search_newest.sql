-- Search reads the newest messages first; without this index every search sorts all messages in every chat. 1 = newest first by createdAt.
CREATE INDEX IF NOT EXISTS "chat_message__created" ON "chat_message" ("createdAt");
