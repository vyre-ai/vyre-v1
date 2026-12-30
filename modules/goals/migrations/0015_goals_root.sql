-- goals: the folders Vyre made as "Goals" inside a project, and the project each was made for. The door reads it (host/src/daemon/goal-guard.ts), so another name for the folder changes nothing.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
CREATE TABLE IF NOT EXISTS goals_root (
  folder_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL
);
