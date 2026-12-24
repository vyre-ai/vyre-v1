-- Where an automation was made, when an agent made it in a chat, and which ones their keeper has already spoken up about. trouble.version: a changed automation that fails is new trouble.
CREATE TABLE IF NOT EXISTS "automations_made_in" (
  "automation_id" TEXT PRIMARY KEY,
  "thread" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "automations_trouble" (
  "automation_id" TEXT PRIMARY KEY,
  "version" INTEGER NOT NULL
);
