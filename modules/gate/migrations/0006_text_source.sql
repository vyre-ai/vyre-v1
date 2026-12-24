-- Where text came from (kernel law 6, host/src/seams/text-source.ts).
-- gate_text_source: a thing written by an agent that had read outside words, or by someone outside. "thread_id" is the chat it was written from.
CREATE TABLE IF NOT EXISTS "gate_text_source" (
  "id" TEXT PRIMARY KEY,
  "source" TEXT NOT NULL,
  "thread_id" TEXT,
  "at" INTEGER NOT NULL
);
-- gate_text_open: such a write, put down before it starts and taken away once its labels are saved. One that failed or was cut off by a stop stays: the ids it was about, and every id made between
-- "at" and "until", count as from outside. "until" is NULL while it runs.
CREATE TABLE IF NOT EXISTS "gate_text_open" (
  "id" TEXT PRIMARY KEY,
  "source" TEXT NOT NULL,
  "thread_id" TEXT,
  "ids" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "until" INTEGER
);
CREATE INDEX IF NOT EXISTS "gate_text_open_at" ON "gate_text_open" ("at", "until");
