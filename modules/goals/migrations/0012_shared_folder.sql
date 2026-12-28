-- goals: goals that got the folder of another goal, or one somebody made by hand, before every goal had its own (0013 fills this once). took: the goal did not make the folder. to_id: the folder made for it
-- after its owner pressed. cleared: what it gave on the old folder is taken back.
-- The questions about it: one for each owner and folder. shown is what the card said when it was made.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
CREATE TABLE IF NOT EXISTS goals_folder_move (
  goal_id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL,
  took INTEGER NOT NULL DEFAULT 0,
  to_id TEXT,
  cleared INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS goals_folder_move__folder ON goals_folder_move (folder_id);
CREATE TABLE IF NOT EXISTS goals_folder_ask (
  folder_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  state TEXT NOT NULL,
  ask_id TEXT NOT NULL,
  task_id TEXT,
  shown TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (folder_id, owner)
);
CREATE INDEX IF NOT EXISTS goals_folder_ask__task ON goals_folder_ask (task_id);
