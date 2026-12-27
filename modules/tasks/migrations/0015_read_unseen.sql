-- The fields of a record that person did not see when it was read (handlers/read-words.ts), as a list. Somebody else who does see one of them learns nothing of it from the task. Empty: not known.
ALTER TABLE "tasks_read" ADD COLUMN "unseen" TEXT;
