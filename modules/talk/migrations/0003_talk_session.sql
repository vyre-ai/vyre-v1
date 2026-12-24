-- talk: a Talk session is opened here and closed by the page, so its minutes can be counted once (L59, what the voice provider charges for the socket).

CREATE TABLE IF NOT EXISTS talk_session (
  "id" TEXT PRIMARY KEY,
  "person" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "threadId" TEXT,
  "startedAt" INTEGER NOT NULL,
  "endedAt" INTEGER
);
