// The engine loop's log kept in the Space's database (cli-sessions.ts engine_sessions): saved and read back whole, one per chat, agent and person, and forgotten with the engine
// session ids when Vyre compacts the chat, Rewind undoes part of it, or the people in it change (forgetSessions).
import test from "node:test";
import assert from "node:assert/strict";
import { forgetSessions, loadLog, logStore, resumeId, saveLog, saveResumeId } from "../cli-sessions.ts";
import { harness, NOW } from "../fixtures/harness.ts";
import type { SessionLog } from "../../../agent/src/engine/store.ts";

const key = { threadId: "thr_1", agentId: "agt_billing", person: "usr_olivia" };
const log = (text: string): SessionLog => ({
  v: 1,
  messages: [
    { role: "user", text },
    { role: "assistant", text: "", calls: [{ id: "c1", name: "records_list", input: { type: "lead" } }] },
    { role: "tool", callId: "c1", name: "records_list", content: "Rivera Holdings", ok: true },
    { role: "assistant", text: "One lead.", calls: [] },
  ],
  upToSeq: 4,
  said: "One lead.",
  at: NOW,
});

test("a saved log reads back whole, and a later save replaces it", () => {
  const h = harness();
  assert.equal(loadLog(h.db, key), null);
  saveLog(h.db, key, log("Who is new?"), NOW);
  assert.deepEqual(loadLog(h.db, key), log("Who is new?"));
  saveLog(h.db, key, log("Who is newer?"), NOW + 1);
  assert.deepEqual(loadLog(h.db, key)?.messages[0], { role: "user", text: "Who is newer?" });
});

test("two people in one chat keep two logs", () => {
  const h = harness();
  saveLog(h.db, key, log("mine"), NOW);
  saveLog(h.db, { ...key, person: "usr_ben" }, log("his"), NOW);
  assert.deepEqual(loadLog(h.db, key)?.messages[0], { role: "user", text: "mine" });
  assert.deepEqual(loadLog(h.db, { ...key, person: "usr_ben" })?.messages[0], { role: "user", text: "his" });
});

test("forgetting the chat's engine sessions forgets the logs of that agent too, and only that agent's", () => {
  const h = harness();
  saveLog(h.db, key, log("a"), NOW);
  saveLog(h.db, { ...key, agentId: "agt_other" }, log("b"), NOW);
  saveResumeId(h.db, { ...key, driver: "claude_code" }, "sess_1", NOW);
  assert.equal(forgetSessions(h.db, "thr_1", "agt_billing"), 2);
  assert.equal(loadLog(h.db, key), null);
  assert.equal(resumeId(h.db, { ...key, driver: "claude_code" }), null);
  assert.notEqual(loadLog(h.db, { ...key, agentId: "agt_other" }), null);
});

test("the store the opener is given reads and writes the same rows", async () => {
  const h = harness();
  const store = logStore(h.db, () => NOW);
  await store.save(key, log("x"));
  assert.deepEqual(await store.load(key), log("x"));
  assert.deepEqual(loadLog(h.db, key), log("x"));
});
