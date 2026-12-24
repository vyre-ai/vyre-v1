-- vault: the paid runs the sandbox's sweep is still asking after (sandbox/src/egress-sweep.ts), so a restart does not forget a run that is spending money. A handle, never a value.
CREATE TABLE IF NOT EXISTS vault_watched_run (
  "id" TEXT PRIMARY KEY,
  "host" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "ref" TEXT,
  "asker" TEXT,
  "spec" TEXT NOT NULL,
  "since" INTEGER NOT NULL,
  "expiresAt" INTEGER NOT NULL
);
