// An agent asks to delete another agent for good (F77): a person is only asked when their yes could do it, and the card says when outside text had been read.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";

const park = (h: Harness, over: Record<string, unknown> = {}) =>
  h.call("gate.park", parkInput({ capName: "agents.delete_for_good", input: { agentId: "agt_spare" }, act: "agent_erase", ...over }), as(bot));
const world = (ownerId: string, admins: string[] = []): Harness => {
  const h = harness({ readAs: true, authorize: (who) => admins.includes(who.id) });
  h.callee("access.principals.get", () => ({ principal: { name: "Alice", owner: alice.id } }));
  h.callee("agents.get", () => ({ agent: { name: "Spare" } }));
  h.callee("agents.trash.list", () => ({ agents: [] }));
  h.callee("agents.share_class", () => ({ class: "personal", ownerId, people: [] }));
  return h;
};
const why = (h: Harness): string => String((h.callsTo("tasks.create")[0]!.input as { why?: string }).why);

test("nobody is asked when the person could not delete the agent anyway", async () => {
  const h = world("usr_someoneelse");
  await assert.rejects(park(h), (e) => codeOf(e) === "validation.not_found");
  assert.equal(h.callsTo("tasks.create").length, 0);
});

test("its owner is asked, and so is somebody who manages access", async () => {
  for (const h of [world(alice.id), world("usr_someoneelse", [alice.id])]) {
    await park(h);
    assert.match(why(h), /^Allow deletes .*It cannot be undone\.$/);
  }
});

test("an agent already in Trash is looked for there: asked only when this person may delete it", async () => {
  for (const [canDelete, asked] of [[true, 1], [false, 0]] as const) {
    const h = world(alice.id);
    h.callee("agents.trash.list", () => ({ agents: [{ agentId: "agt_spare", canDelete }] }));
    h.callee("agents.share_class", () => assert.fail("a trashed agent has no share class"));
    await park(h).catch((e) => assert.equal(codeOf(e), "validation.not_found"));
    assert.equal(h.callsTo("tasks.create").length, asked);
  }
});

test("the card says when the agent had read outside text first", async () => {
  const h = world(alice.id);
  h.db.run("INSERT INTO gate_taint (thread_id, source, at) VALUES ('thr_1', 'mail', 1)");
  await park(h, { threadId: "thr_1" });
  assert.match(why(h), /^The agent had read text from outside before asking\. Allow deletes /);
});
