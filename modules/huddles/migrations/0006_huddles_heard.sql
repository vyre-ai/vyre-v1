-- huddles: how many sentences people have said in this huddle (notes are written only if something was said) and when the last one was, when each agent last spoke, and which written replies have been read aloud. Comments carry no semicolons.
ALTER TABLE "huddles_huddle" ADD COLUMN "heard" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "huddles_huddle" ADD COLUMN "heardAt" INTEGER;
ALTER TABLE "huddles_party" ADD COLUMN "saidAt" INTEGER;
CREATE TABLE IF NOT EXISTS "huddles_voiced" (
  "message" TEXT PRIMARY KEY,
  "huddle" TEXT NOT NULL,
  "at" INTEGER NOT NULL
);
