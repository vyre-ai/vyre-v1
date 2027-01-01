-- Who worked on which computer: minutes per agent per hour, counted once a minute, kept 30 days.
CREATE TABLE IF NOT EXISTS "machines_use" (
  "machine_id" TEXT NOT NULL,
  "hour" INTEGER NOT NULL,
  "agent_id" TEXT NOT NULL,
  "minutes" INTEGER NOT NULL,
  PRIMARY KEY ("machine_id", "hour", "agent_id")
);
