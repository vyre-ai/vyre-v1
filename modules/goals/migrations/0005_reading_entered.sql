-- A reading a person typed in (a number's history imported with goals.number.set and a past time), not one taken from the source: who entered it, so the trend can show it differently.
CREATE TABLE IF NOT EXISTS "goals_reading_entered" (
  "goal_id" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "by" TEXT NOT NULL,
  PRIMARY KEY ("goal_id", "at")
);
