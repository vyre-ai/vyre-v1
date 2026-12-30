-- An agent that was in the Trash or being erased when its project got a new chat has no seat there (handlers/rechat.ts). It is noted here, and seated if it comes back.
CREATE TABLE IF NOT EXISTS "projects_seat_owed" ("projectId" TEXT NOT NULL, "agentId" TEXT NOT NULL, PRIMARY KEY ("projectId", "agentId"));
