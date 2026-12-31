-- Why an ask left without a yes or a no from anybody (team/v1/think/asks.md, "Not needed any more"). NULL: a person or a rule decided it.
ALTER TABLE gate_holds ADD COLUMN "ended_why" TEXT;
