// What takes away an Automation's right to post in channels: off, deleted, its person gone, or its steps changed by an agent.
import test from "node:test";
import assert from "node:assert/strict";
import { postingEnded, postingGrants } from "./automation-posts.ts";

const person = { principal: { kind: "person", id: "usr_a" }, origin: "user" };
const agent = { principal: { kind: "agent", id: "agt_a" }, origin: "engine" };
const mcp = { ...person, origin: "mcp" };
const host = { principal: { kind: "service", id: "svc_host" } };
const gone = (type: string, payload: object, by: Parameters<typeof postingEnded>[2]): string[] =>
  postingEnded((id) => (id === "aut_1" ? ["gnt_1"] : []), [{ type, payload: { automationId: "aut_1", ...payload } } as never], by).map((e) => `${e.type} ${e.id}`);
const TAKEN = ["grant.revoked gnt_1"];

test("off, deleted and its person gone take it away, whoever does it", () => {
  for (const by of [person, agent, host]) {
    assert.deepEqual(gone("automation.disabled", {}, by), TAKEN);
    assert.deepEqual(gone("automation.deleted", {}, by), TAKEN);
    assert.deepEqual(gone("automation.updated", { fields: ["status"] }, by), TAKEN);
  }
});

test("steps changed by an agent take it away, also through the outside door; a person's save and the server's own do not", () => {
  const changed = { fields: ["name", "definition"] };
  for (const by of [agent, mcp]) assert.deepEqual(gone("automation.updated", changed, by), TAKEN);
  for (const by of [person, host]) assert.deepEqual(gone("automation.updated", changed, by), []);
  assert.deepEqual(gone("automation.updated", { fields: ["draft"] }, agent), [], "a draft changes nothing that runs");
});

test("a pause keeps it", () => {
  assert.deepEqual(gone("automation.disabled", { reason: "too_many_runs" }, host), []);
  assert.deepEqual(gone("automation.enabled", {}, agent), []);
});

test("only its own channels: not its mailbox, not another Automation's channel", () => {
  const row = (id: string, resource_type: string, source?: string) => ({ row: { id, resource_type, source } });
  assert.deepEqual(postingGrants([row("a", "channel", "automation:aut_1"), row("b", "mailbox", "automation:aut_1"), row("c", "channel", "automation:aut_2"), row("d", "channel")], "aut_1"), ["a"]);
});
