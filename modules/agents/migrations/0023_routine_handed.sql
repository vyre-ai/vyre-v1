-- A routine that was handed on: its words when it left ("bodyJson"), whether it ran then, and whether its holder saved it since. "waiting": it came back with words its owner has not agreed to yet.
CREATE TABLE IF NOT EXISTS "agents_routine_was" (
  "routineId" TEXT PRIMARY KEY,
  "bodyJson" TEXT,
  "enabled" INTEGER NOT NULL,
  "touched" INTEGER NOT NULL DEFAULT 0,
  "waiting" INTEGER NOT NULL DEFAULT 0
);
-- The one item in Needs you that asks a routine's owner to switch it on, or to delete it. "state": wanted (the server makes it), open, drop (no longer true: the server takes it back).
CREATE TABLE IF NOT EXISTS "agents_routine_ask" (
  "id" TEXT PRIMARY KEY,
  "routineId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "fromId" TEXT,
  "state" TEXT NOT NULL,
  "press" TEXT,
  "taskId" TEXT,
  "at" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "agents_routine_ask_routine" ON "agents_routine_ask" ("routineId");
