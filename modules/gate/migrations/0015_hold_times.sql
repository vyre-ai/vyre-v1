-- how long a person holds an ask for one action, when they set their own
CREATE TABLE "gate_hold_times" (
  "person" TEXT NOT NULL,
  "cap" TEXT NOT NULL,
  "seconds" INTEGER NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY ("person", "cap")
);
