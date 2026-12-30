-- A one-time alarm: the instant a routine runs, once. Such a routine has no schedule (cron "") and switches itself off when its time has passed.
ALTER TABLE "agents_routine" ADD COLUMN "runAt" INTEGER;
