-- what went without asking under an Always allow rule, for the quiet line in the chat
CREATE TABLE "gate_rule_uses" (
  "rule_id" TEXT NOT NULL,
  "person" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "thread_id" TEXT NOT NULL,
  "act" TEXT NOT NULL,
  "cap" TEXT NOT NULL,
  "target" TEXT NOT NULL,
  "used_at" INTEGER NOT NULL,
  PRIMARY KEY ("rule_id", "thread_id", "cap", "target")
);
CREATE INDEX "gate_rule_uses_person" ON "gate_rule_uses" ("person", "used_at");
