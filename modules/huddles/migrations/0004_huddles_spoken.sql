-- huddles: how many characters agents have spoken in this huddle, so a loop of an agent cannot spend the Space's voice key without end. Comments carry no semicolons.
ALTER TABLE "huddles_huddle" ADD COLUMN "spokenChars" INTEGER NOT NULL DEFAULT 0;
