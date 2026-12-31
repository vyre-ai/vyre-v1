-- Whose words a routine is, as they were when that person last said so: they saved it themselves, or asked their agent for it in a message of their own. The words, the time and what it watches are kept with it, so a change by
-- anybody else, whatever path it takes, makes it nobody's until the person says so again. Routines from before this have no row: they run as they did, and count as nobody's word.
CREATE TABLE IF NOT EXISTS "agents_routine_word" (
  "routineId" TEXT PRIMARY KEY,
  "person" TEXT NOT NULL,
  "byHand" INTEGER NOT NULL,
  "bodyJson" TEXT NOT NULL
);
