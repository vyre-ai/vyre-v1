-- The card that asks whether to keep noticed work as a skill: which card, and which agent did the work.
ALTER TABLE "automations_noticed" ADD COLUMN "task_id" TEXT;
ALTER TABLE "automations_noticed" ADD COLUMN "agent_id" TEXT;
