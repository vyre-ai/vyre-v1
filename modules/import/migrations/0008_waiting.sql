-- A chat that came in while there was no license code has no project yet. This is the name its project gets; identityKey says which folder. Empty: nothing waits.
ALTER TABLE "import_conversation" ADD COLUMN "waitingName" TEXT;
