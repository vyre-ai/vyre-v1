-- The version of a shared number's meaning that the goal's owner agreed to.
ALTER TABLE "goals_goal" ADD COLUMN "source_version" INTEGER;
