-- Goals somebody paused, copied from goal.status_changed: their cards stay out of Needs you until the goal goes on.
CREATE TABLE IF NOT EXISTS "tasks_quiet" (
  "goal_id" TEXT PRIMARY KEY
);
