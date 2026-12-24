-- The time zone a routine's clock is read in: the zone of the person it is for. None is UTC, which is what every routine saved before this was read in, so none of them moves.
ALTER TABLE "agents_routine" ADD COLUMN "tz" TEXT;
