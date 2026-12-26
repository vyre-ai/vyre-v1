-- A channel that is becoming a project (handlers/from-channel.ts): written before anything is made, so a stop halfway is finished with the same record and folder. done: everybody has their access.
CREATE TABLE IF NOT EXISTS "projects_from_channel" (
  "key" TEXT PRIMARY KEY,
  "channelId" TEXT NOT NULL,
  "who" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "open" INTEGER NOT NULL,
  "asleep" INTEGER NOT NULL,
  "folderId" TEXT,
  "recordId" TEXT,
  "done" INTEGER NOT NULL
);
