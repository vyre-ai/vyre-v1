-- The hearts people gave an agent's answers (handlers/hearts.ts): ids only, never words. A heart taken back keeps its row, off, so the same event handed over again cannot bring it back.
CREATE TABLE IF NOT EXISTS "memory_hearts" (
  "person" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "on" INTEGER NOT NULL,
  "fact_id" TEXT,
  PRIMARY KEY ("person", "message_id")
);
CREATE INDEX IF NOT EXISTS "memory_hearts_message" ON "memory_hearts" ("message_id");
CREATE INDEX IF NOT EXISTS "memory_hearts_fact" ON "memory_hearts" ("fact_id");
