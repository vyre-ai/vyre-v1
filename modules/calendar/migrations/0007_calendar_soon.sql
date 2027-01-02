-- Which meetings were already said to start soon: once for each lead and each start time, so a moved meeting is said again.
CREATE TABLE IF NOT EXISTS calendar_soon (
  "eventId" TEXT NOT NULL,
  "startsAt" INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  PRIMARY KEY ("eventId", "startsAt", minutes)
);
