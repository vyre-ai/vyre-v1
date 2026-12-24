-- notifications: which notifications are urgent (DESIGN-kernel L58), decided by code when the row is filed and never by a caller, and the words a person said are urgent.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
ALTER TABLE "notifications_items" ADD COLUMN "urgent" INTEGER;
CREATE TABLE IF NOT EXISTS "notifications_urgent_words" (
  "person" TEXT PRIMARY KEY,
  "words" TEXT NOT NULL
);
