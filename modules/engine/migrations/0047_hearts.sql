-- A heart on an agent's answer that memory has not read yet (handlers/hearts.ts): ids only. tries and next_at are written before memory is asked, so a server that stops halfway asks again, a few times at most.
CREATE TABLE IF NOT EXISTS "engine_hearts" (
  "person" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "tries" INTEGER NOT NULL DEFAULT 0,
  "next_at" INTEGER NOT NULL,
  PRIMARY KEY ("person", "message_id")
);
CREATE INDEX IF NOT EXISTS "engine_hearts_due" ON "engine_hearts" ("next_at");
