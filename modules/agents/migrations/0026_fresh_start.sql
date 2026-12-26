-- A fresh start of the Space (Forum #kqz0bpb4): the one job that takes every agent and chat made before "at". The row says how far it is, so a restart goes on where it stopped.
CREATE TABLE IF NOT EXISTS "agents_fresh_start" (
  "at" INTEGER PRIMARY KEY,
  "by" TEXT NOT NULL,
  "backupId" TEXT NOT NULL,
  "step" TEXT NOT NULL,
  "doneAt" INTEGER
);
