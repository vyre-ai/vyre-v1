-- an Always allow rule may hold for one project: every chat in it
ALTER TABLE "gate_grants" ADD COLUMN "project_id" TEXT;
