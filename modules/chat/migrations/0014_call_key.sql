-- What a call made, by the key its caller gave it (DESIGN-AGENTS-2.0 part 4). The row is written with the chat or the message itself, so a caller that got no answer and asks again gets the first answer and makes nothing new.
-- input_hash tells a repeat from another call under the same key. made holds ids only, never words. Rows go after 30 days, as the keys at the door do.
CREATE TABLE IF NOT EXISTS "chat_call_key" ("caller" TEXT NOT NULL, "cap" TEXT NOT NULL, "key" TEXT NOT NULL, "input_hash" TEXT NOT NULL, "made" TEXT NOT NULL, "at" INTEGER NOT NULL, PRIMARY KEY ("caller", "cap", "key"));
CREATE INDEX IF NOT EXISTS "chat_call_key__at" ON "chat_call_key" ("at");
