-- identity: wrong passwords and codes, counted for each place they come from, so a stranger's guesses never keep the person themselves out.
-- "source" is the sign-in a device already holds, or a short hash of the caller's address. Never the address itself.
CREATE TABLE IF NOT EXISTS "identity_tries" (
  "person_id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "fails" INTEGER NOT NULL,
  "locked_until" INTEGER NOT NULL,
  "last_ok" INTEGER NOT NULL,
  "last_at" INTEGER NOT NULL,
  PRIMARY KEY ("person_id", "source")
);
CREATE INDEX IF NOT EXISTS identity_tries_last_at ON identity_tries (last_at);
-- All wrong tries of the hour from places the person never signed in from: guessing from very many addresses stops here.
CREATE TABLE IF NOT EXISTS "identity_try_totals" (
  "person_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "fails" INTEGER NOT NULL,
  "since" INTEGER NOT NULL,
  PRIMARY KEY ("person_id", "kind")
);
