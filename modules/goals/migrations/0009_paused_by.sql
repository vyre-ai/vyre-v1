-- Who paused a goal and since when, so its page can say so. Empty for a goal that is not paused; no person for a pause the budget made.
ALTER TABLE "goals_goal" ADD COLUMN "paused_by" TEXT;
ALTER TABLE "goals_goal" ADD COLUMN "paused_at" INTEGER;
