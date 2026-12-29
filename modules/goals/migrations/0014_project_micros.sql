-- What the budget door counts for this goal: all the money spent in its project since the goal began, paid tools and other chats too. Empty while the project has another open goal with a budget.
ALTER TABLE "goals_goal" ADD COLUMN "project_micros" INTEGER;
