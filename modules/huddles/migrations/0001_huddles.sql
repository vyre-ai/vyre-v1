-- huddles: the room of a thread that is being spoken in. One row per huddle and one row per party (a person, an agent or an outside guest). No audio and no transcript here:
-- a person's words are lines of the thread (chat), and the speech-to-text token comes from talk.session. A guest's contact (phone, email) lives only in this table and is never put in an event.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
CREATE TABLE IF NOT EXISTS "huddles_huddle" (
  "id" TEXT PRIMARY KEY,
  "thread" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "startedBy" TEXT NOT NULL,
  "startedAt" INTEGER NOT NULL,
  "endedAt" INTEGER,
  "endReason" TEXT,
  "floor" TEXT
);
CREATE INDEX IF NOT EXISTS "huddles_huddle__thread" ON "huddles_huddle" ("thread", "state");
CREATE TABLE IF NOT EXISTS "huddles_party" (
  "huddle" TEXT NOT NULL,
  "who" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT,
  "contact" TEXT,
  "via" TEXT NOT NULL,
  "muted" INTEGER NOT NULL DEFAULT 0,
  "speaking" INTEGER NOT NULL DEFAULT 0,
  "state" TEXT NOT NULL,
  "broughtBy" TEXT,
  "joinedAt" INTEGER,
  "leftAt" INTEGER,
  PRIMARY KEY ("huddle", "who")
);
CREATE INDEX IF NOT EXISTS "huddles_party__who" ON "huddles_party" ("who", "state");
