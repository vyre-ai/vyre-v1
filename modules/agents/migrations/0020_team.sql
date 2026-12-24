-- The team an agent is on, in the words a person typed. The team colour is carried by the faces of its members (lib/faces.ts), so there is no teams table to keep in step.
ALTER TABLE "agents_agent" ADD COLUMN "team" TEXT;
