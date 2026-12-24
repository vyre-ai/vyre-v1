-- huddles: the relay's secret, sealed in the Space so a restart does not end a call (one row), and when each contact was last sent a link, across every huddle of the Space (a hash of the contact, never the contact).
-- Comments carry no semicolons.
CREATE TABLE IF NOT EXISTS "huddles_relay" (
  "id" INTEGER PRIMARY KEY,
  "sealed" TEXT NOT NULL,
  "at" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "huddles_sent" (
  "key" TEXT PRIMARY KEY,
  "at" INTEGER NOT NULL
);
