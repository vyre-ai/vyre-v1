// Only the writer's own Assistant comes into a chat by being called there (lead, 24 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { calledAssistant } from "../own-assistant.ts";

const call = async (cap: string, input: unknown): Promise<unknown> => {
  assert.equal(cap, "agents.assistant_of");
  return (input as { personId: string }).personId === "usr_anna" ? { agentId: "agt_annas" } : {};
};
const agent = (id: string) => ({ kind: "agent" as const, id });

test("the writer's own Assistant is named when it is called", async () => {
  assert.equal(await calledAssistant(call, "usr_anna", [agent("agt_dex"), agent("agt_annas")]), "agt_annas");
});
test("another agent, somebody else's Assistant, or nobody named brings nothing in", async () => {
  assert.equal(await calledAssistant(call, "usr_anna", [agent("agt_dex")]), undefined);
  assert.equal(await calledAssistant(call, "usr_ben", [agent("agt_annas")]), undefined);
  assert.equal(await calledAssistant(call, "usr_anna", [{ kind: "person", id: "usr_ben" }]), undefined);
});
