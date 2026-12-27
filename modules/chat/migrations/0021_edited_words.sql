-- What a written message said before it was edited. An edit takes words off the screen, not out of an agent that read them, so the Forum still compares posts with them.
CREATE TABLE IF NOT EXISTS "chat_message_past" ("message" TEXT NOT NULL, "body" TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS "chat_message_past_message" ON "chat_message_past" ("message");
