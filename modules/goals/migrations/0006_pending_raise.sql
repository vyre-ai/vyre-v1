-- The budget door's card: what raising the budget means, kept on the goal (the card's task, the budget it was made against, the budget it raises to), never read back from the task's notes.
ALTER TABLE "goals_goal" ADD COLUMN "pending_raise" TEXT;
