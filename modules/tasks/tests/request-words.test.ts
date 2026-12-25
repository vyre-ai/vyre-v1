// Who reads the words of a request for a yes: who it is about and who may decide it. An admin who may only open the task sees that it waits, and nothing of what it says.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";

type Who = Parameters<ReturnType<typeof harness>["call"]>[2];
const GATE = { id: "svc_host", kind: "service" as const };
const [asked, admin] = [{ id: "usr_asked" }, { id: "usr_admin" }];
const asks = { id: "agt_asks", kind: "agent" as const, actingFor: asked.id };
const adminsAgent = { id: "agt_other", kind: "agent" as const, actingFor: admin.id };
const WORDS = "zebra-lantern";

async function made(source: { kind: string; id: string }, personOnly: boolean) {
  // everybody may open and manage it, as an admin may; only who asks is let in by name
  const h = harness({ authorize: (who, _a, r) => r.type === "task" && !String(r.id).startsWith("rol_") && who.id !== "usr_none", namedOn: (_t, id) => id === asks.id || id === asked.id });
  const approver = { kind: "person", id: asked.id };
  const blocks = [{ type: "record_card", v: 1, data: { title: WORDS } }];
  const id = (await h.call("tasks.create", { title: `Send ${WORDS}`, summary: WORDS, why: WORDS, kind: "approve", assigned: approver, approver, source, blocks }, GATE)).task.id as string;
  if (personOnly) await h.call("tasks.working_notes.set", { taskId: id, key: "gate.person_only", value: "1" }, GATE);
  const reads = async (who: Who): Promise<string[]> => {
    const out: string[] = [];
    for (const [cap, input] of [["tasks.get", { taskId: id }], ["tasks.list", { scope: "all" }], ["tasks.index", { scope: "everyone" }], ["tasks.index", { scope: "everyone", q: WORDS }], ["tasks.history", { taskId: id }]] as const) {
      const said = JSON.stringify(await h.call(cap, input, who));
      if (said.includes(WORDS)) out.push(cap);
      if ("q" in input && said.includes(id)) out.push("found by its words");
    }
    return out;
  };
  return { h, id, reads };
}
const ALL = ["tasks.get", "tasks.list", "tasks.index", "tasks.index", "found by its words"];

for (const [name, source, only] of [["a held act only its person decides", { kind: "gate", id: "dec_x" }, true], ["something to remember for more people", { kind: "manual", id: "prm_x" }, false]] as const)
  test(`${name}: its people read it, an admin and an admin\x27s agent see only that it waits`, async () => {
    const { h, id, reads } = await made(source, only);
    for (const who of [asked, asks, GATE]) assert.deepEqual(await reads(who), ALL, who.id);
    for (const who of [admin, adminsAgent]) {
      assert.deepEqual(await reads(who), [], who.id);
      const t = (await h.call("tasks.get", { taskId: id }, who)).task;
      assert.deepEqual([t.title, t.blocks, t.actions, t.state], ["A private request", [], [], "awaiting_approval"]);
    }
    await h.call("tasks.followers.add", { taskId: id, follower: admin.id }, admin);
    assert.deepEqual(await reads(admin), [], "following it tells no more");
  });

test("the agent that asks does not read it for somebody else", async () => {
  const { reads } = await made({ kind: "gate", id: "dec_x" }, true);
  assert.deepEqual(await reads({ ...asks, actingFor: admin.id }), []);
});

test("a held act an admin may decide is read by the admin first", async () => {
  const { reads } = await made({ kind: "gate", id: "dec_x" }, false);
  assert.deepEqual(await reads(admin), ALL);
});
