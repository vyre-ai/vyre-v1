// A template is there for the whole company, and its title is the agent's words too: an agent saves none when something it read in this chat is closed to anyone.
import test from "node:test";
import assert from "node:assert/strict";
import { forgetRead } from "../../../host/src/seams/answer-kept.ts";
import { clearReads, noteRead } from "../../../host/src/seams/answer-reads.ts";
import { harness } from "../fixtures/db.ts";
import type { Caller, Harness } from "../fixtures/db.ts";

const resource = { type: "task", id: "tsk_closed" };
const scout: Caller = { id: "agt_scout", kind: "agent", actingFor: "usr_alice", thread: "thr_1" };
const reading = (t: { after: (f: () => void) => void }, resource: { type: string; id: string }): void => {
  noteRead({ thread: "thr_1", agent: "agt_scout", asker: "usr_alice", resource });
  t.after(() => {
    clearReads("thr_1", "agt_scout", "usr_alice");
    forgetRead("thr_1", "agt_scout", resource);
  });
};
const world = (closedTo?: string): Harness => {
  const h = harness({ closed: (who) => who === closedTo });
  h.callee("automations.get", () => ({ automation: { name: "Mail", definition: { triggers: [], nodes: [] } } }));
  return h;
};
let n = 0;
const save = (h: Harness, who: Caller) => h.call("templates.save", { kind: "automation", ref: "aut_1", title: "310k", idempotencyKey: `s${++n}` }, who);
const reason = (e: unknown): unknown => (e as { error?: { details?: { reason?: unknown } } }).error?.details?.reason;

test("an agent saves no template when something it read is closed to anyone; a person may, and so may an agent when all may open it", async (t) => {
  reading(t, resource);
  const h = world("usr_bob");
  await assert.rejects(save(h, scout), (e) => reason(e) === "not_open_to_everyone");
  assert.equal(h.rows("templates_template").length, 0);
  await save(h, { id: "usr_alice" });
  await save(h, { ...scout, thread: "thr_new" });
  await save(world(), scout);
});

test("having opened the Automation it saves does not hold the template back", async (t) => {
  reading(t, { type: "automation", id: "aut_1" });
  await save(world("usr_bob"), scout);
});
