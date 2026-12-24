-- The agent that made this one (a helper), so that a helper cannot approve its maker's work (tasks, own-work.ts). Empty for an agent a person made, and for one made before this version.
ALTER TABLE "agents_agent" ADD COLUMN "madeBy" TEXT;
