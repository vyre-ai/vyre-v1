-- One matter, one agent (lib/matter.ts). One row per try, person key and subject. state is sending (taken, or a send whose end is not known), sent, or waiting (a card with task_id waits for a yes).
-- A sent or sending row counts until until_at. A waiting row counts while its card does.
CREATE TABLE IF NOT EXISTS "gate_matter" (
  "attempt" TEXT NOT NULL,
  "person_key" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL DEFAULT '',
  "person" TEXT,
  "state" TEXT NOT NULL,
  "task_id" TEXT,
  "until_at" INTEGER NOT NULL,
  PRIMARY KEY ("attempt", "person_key", "subject")
);
CREATE INDEX IF NOT EXISTS "gate_matter_key" ON "gate_matter" ("person_key");
