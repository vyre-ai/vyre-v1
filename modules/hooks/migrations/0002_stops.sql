-- One row per stop line a hook left in a chat, so an answer to that line is about that act and no other.
CREATE TABLE IF NOT EXISTS "hooks_stop" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "message_id" TEXT NOT NULL UNIQUE,
  "hook_id" TEXT NOT NULL,
  "event" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "act" TEXT NOT NULL,
  "targets" TEXT NOT NULL,
  "words" TEXT NOT NULL,
  "readable" INTEGER NOT NULL,
  "print" TEXT NOT NULL,
  "answer" TEXT,
  "by" TEXT,
  "expires_at" INTEGER,
  "used_at" INTEGER,
  "at" INTEGER NOT NULL
);

-- The always-allow rules whose act a person has seen in full: made from a stop line, or kept after a look. A rule without a row here was made before stop lines were kept.
CREATE TABLE IF NOT EXISTS "hooks_allow_seen" (
  "allow_id" TEXT PRIMARY KEY,
  "by" TEXT NOT NULL,
  "at" INTEGER NOT NULL
);
