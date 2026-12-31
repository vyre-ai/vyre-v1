-- The live board of a project: a drawing kept by the project itself, one row for each version. The newest row counts; one without a program means the board was taken off. "broke": why it could not be shown, once the lead was told.
CREATE TABLE IF NOT EXISTS "projects_board" (
  "projectId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "program" TEXT,
  "by" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "broke" TEXT,
  PRIMARY KEY ("projectId", "version")
);
