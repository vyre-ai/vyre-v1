// Which row "your agent" means, and what a person with no agent gets.
import test from "node:test";
import assert from "node:assert/strict";
import { chiefRow, NO_AGENT_ID, NO_AGENT_LINE } from "./agent-kind.ts";

test("your agent is the Chief of Staff, else the row of kind assistant, else nothing", () => {
  const old = { id: "a", kind: "assistant" };
  const chief = { id: "b", kind: "agent", chief: true };
  assert.equal(chiefRow([old, chief]), chief);
  assert.equal(chiefRow([{ id: "c", kind: "agent" }, old]), old);
  assert.equal(chiefRow([{ id: "c", kind: "agent" }]), undefined);
  assert.equal(chiefRow([]), undefined);
});

test("the line a person with no agent reads says where to make one", () => {
  assert.equal(NO_AGENT_LINE, "You have no agent yet. Make one in Team.");
  assert.equal(NO_AGENT_ID, "assistant");
});
