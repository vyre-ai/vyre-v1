-- The small picture a project is known by, picked by a manager. One row per project that has one; taking it off deletes it.
CREATE TABLE IF NOT EXISTS "projects_mark" (
  "projectId" TEXT PRIMARY KEY,
  "mark" TEXT NOT NULL
);
