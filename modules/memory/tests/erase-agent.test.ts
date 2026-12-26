// F77: a person's memory is the person's. Deleting an agent for good deletes the agent's own layer; a person-layer fact that carried the agent's id keeps its row, is still recalled for that person, and loses
// only the agent scope.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, hostCalls } from "../impl.ts";
import { harness, seedFact } from "../fixtures/harness.ts";

const erase = hostCalls["memory.erase_agent"] as (ctx: unknown, i: unknown) => unknown;

test("the agent's own layer goes; a person-layer fact scoped to the agent survives, unscoped, and is still there for that person", async () => {
  const h = harness();
  seedFact(h, { id: "fct_own", layer: "agent", agentId: "agt_desk", text: "Desk keeps the invoices list." });
  seedFact(h, { id: "fct_mine", layer: "person", agentId: "agt_desk", text: "I prefer short answers." });
  await erase(h.ctx, { agentId: "agt_desk", dry: false });
  const rows = h.db.all("SELECT id, agent_id, status FROM memory_facts ORDER BY id") as Array<Record<string, unknown>>;
  assert.deepEqual(
    rows.map((r) => r["id"]),
    ["fct_mine"],
    "only the person's fact is left",
  );
  assert.equal(rows[0]!["agent_id"], null, "it lost the agent scope and kept its row");
  assert.notEqual(rows[0]!["status"], "removed");
});

// The list of what an agent was told, and of which answer used which memory, holds ids only. They still go with the agent, the chat or the person.
const LOG =
  "CREATE TABLE IF NOT EXISTS memory_recall_log (thread_id TEXT NOT NULL, message_id TEXT NOT NULL, agent_id TEXT, asker TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, PRIMARY KEY (thread_id, message_id, kind, ref))";
function told() {
  const h = harness();
  seedFact(h, { id: "fct_own", layer: "agent", agentId: "agt_desk", text: "Desk keeps the invoices list." });
  h.db.run(LOG);
  const rows: Array<[string, string, string, string]> = [
    ["thr_a", "agt_desk", "usr_dana", "fct_1"],
    ["thr_a", "agt_desk2", "usr_dana", "fct_1"],
    ["thr_b", "agt_mira", "usr_dana2", "fct_own"],
    ["thr_b", "agt_mira", "usr_dana2", "fct_2"],
  ];
  rows.forEach(([thread, agent, asker, fact], n) => {
    h.db.run("INSERT INTO memory_pointer_log (thread_id, ref, at) VALUES (?, ?, 1)", thread, `${agent} ${asker} fact:${fact}`);
    h.db.run("INSERT INTO memory_recall_log VALUES (?, ?, ?, ?, 1, 'fact', ?)", thread, `msg_${n}`, agent, asker, fact);
  });
  const left = () => ({
    told: h.rows("SELECT ref FROM memory_pointer_log ORDER BY rowid").map((r) => r["ref"]),
    used: h.rows("SELECT message_id FROM memory_recall_log ORDER BY message_id").map((r) => r["message_id"]),
  });
  return { h, left };
}
const gone = (h: ReturnType<typeof harness>, name: string, payload: Record<string, unknown>) =>
  consumers["memory.told_gone"].run(h.ctx, { name, seq: 1, payload });

test("deleting an agent for good takes the list of what it was told, and its own facts out of the lists of others; other agents keep theirs", async () => {
  const { h, left } = told();
  await erase(h.ctx, { agentId: "agt_desk", dry: true });
  assert.equal(left().told.length, 4, "asking first takes nothing");
  await erase(h.ctx, { agentId: "agt_desk", dry: false });
  assert.deepEqual(left(), { told: ["agt_desk2 usr_dana fact:fct_1", "agt_mira usr_dana2 fact:fct_2"], used: ["msg_1", "msg_3"] });
});

test("a chat erased for good takes its lists along; another chat keeps its own", async () => {
  const { h, left } = told();
  h.db.run("INSERT INTO memory_pointer_state (thread_id, last_idx) VALUES ('thr_a', 3), ('thr_b', 4)");
  await gone(h, "thread.erased", { threadId: "thr_a" });
  assert.deepEqual(left(), { told: ["agt_mira usr_dana2 fact:fct_own", "agt_mira usr_dana2 fact:fct_2"], used: ["msg_2", "msg_3"] });
  assert.deepEqual(h.rows("SELECT thread_id FROM memory_pointer_state").map((r) => r["thread_id"]), ["thr_b"]);
});

test("a person removed from the Space takes the lists made for them; a person with a longer id keeps theirs", async () => {
  const { h, left } = told();
  await gone(h, "member.removed", { personId: "usr_dana" });
  assert.deepEqual(left(), { told: ["agt_mira usr_dana2 fact:fct_own", "agt_mira usr_dana2 fact:fct_2"], used: ["msg_2", "msg_3"] });
});
