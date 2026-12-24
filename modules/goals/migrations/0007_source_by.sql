-- Who agreed to what the goal counts: its source is read with the owner's access, so only while this is the owner. A goal already running was started by its owner; a draft is agreed to when they press Start.
ALTER TABLE "goals_goal" ADD COLUMN "source_by" TEXT;
UPDATE "goals_goal" SET "source_by" = "owner" WHERE "status" <> 'draft';
