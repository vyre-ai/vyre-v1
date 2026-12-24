-- The note an agent leaves with a wait (what it was doing, what it expects, what to do when it comes): read back with the result when the wait ends.
ALTER TABLE "runs_waits" ADD COLUMN "note" TEXT;
