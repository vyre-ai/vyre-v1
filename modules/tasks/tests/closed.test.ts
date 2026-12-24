// A task the door closes to somebody is closed to them everywhere in the module, whatever part they had in it: the lists, what needs them, and the tasks they name beside their own.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";

const me = { id: "usr_me" };
const bob = { id: "usr_bob" };
const newTask = (o: { title: string }) => ({ ...o, assigned: { kind: "person", id: me.id } });

test("somebody with a part in a closed task has it in no list, and an agent that acts for them neither", async () => {
  let shut = new Set<string>();
  const h = harness({ closed: (who, r) => who === bob.id && r.id !== null && shut.has(r.id) });
  const mk = async (title: string, more: object = {}) =>
    (await h.call("tasks.create", { ...newTask({ title }), assigned: { kind: "person", id: bob.id }, ...more }, me)).task.id as string;
  const closed = await mk("Closed one");
  const open = await mk("Open one");
  const followed = await mk("Followed one", { assigned: { kind: "person", id: "usr_else" } });
  await h.call("tasks.followers.add", { taskId: followed, follower: bob.id }, me);
  const lists = async (who: Parameters<ReturnType<typeof harness>["call"]>[2]) => {
    const out: string[] = [];
    for (const [cap, input] of [["tasks.list", { scope: "all" }], ["tasks.list", { scope: "mine" }], ["tasks.my_work", {}], ["tasks.needs_you", {}], ["tasks.index", { scope: "mine" }], ["tasks.index", { scope: "everyone" }]] as const)
      out.push(JSON.stringify(await h.call(cap, input, who)));
    return out;
  };
  assert.ok((await lists(bob)).every((l) => l.includes(open) && l.includes(closed)), "both are listed while both are open");
  shut = new Set([closed, followed]);
  for (const who of [bob, { id: "agt_x", kind: "agent" as const, actingFor: bob.id }])
    for (const l of await lists(who)) assert.ok(!l.includes(closed) && !l.includes(followed), l.slice(0, 200));
  assert.ok((await lists(bob)).every((l) => l.includes(open)), "the open one stays");
  await assert.rejects(h.call("tasks.get", { taskId: closed }, bob));
  shut = new Set();
  assert.ok((await lists(bob)).every((l) => l.includes(closed)), "open again, back in the lists");
});

test("a closed task cannot be named as the one above or the one to wait on, and says the same as a missing one", async () => {
  let shut = "";
  const h = harness({ closed: (who, r) => who === bob.id && r.id === shut });
  const mk = async (who: Parameters<ReturnType<typeof harness>["call"]>[2], title: string) => (await h.call("tasks.create", newTask({ title }), who)).task.id as string;
  shut = await mk(me, "Closed one");
  const open = await mk(me, "Open one");
  const own = await mk(bob, "Bob's own");
  const said = async (id: string, cap: string, input: object) =>
    h.call(cap, input, bob).then(
      () => "yes",
      (e: { error?: { code: string; message: string } }) => `${e.error?.code} ${e.error?.message}`.replaceAll(id, "ID"),
    );
  for (const [cap, input] of [
    ["tasks.create", (id: string) => ({ ...newTask({ title: "x" }), parentTaskId: id })],
    ["tasks.create", (id: string) => ({ ...newTask({ title: "x" }), dependsOn: [id] })],
    ["tasks.update", (id: string) => ({ taskId: own, parentTaskId: id })],
    ["tasks.dependencies.add", (id: string) => ({ taskId: own, dependsOnId: id })],
  ] as const) {
    const no = await said(shut, cap, input(shut));
    assert.notEqual(no, "yes", cap);
    assert.equal(no, await said("tsk_zzzzzzzzzzzzzz", cap, input("tsk_zzzzzzzzzzzzzz")), cap);
  }
  assert.equal(await said(open, "tasks.dependencies.add", { taskId: own, dependsOnId: open }), "yes");
});

const GATE = { id: "svc_host", kind: "service" as const };
for (const source of [{ kind: "gate", id: "dec_x" }, { kind: "manual", id: "prm_x" }]) {
  test(`a request for a yes (${source.kind}) is in no list of another agent of the person asked, and stays with the agent that asks`, async () => {
    const [asks, other] = [{ id: "agt_asks", kind: "agent" as const, actingFor: bob.id }, { id: "agt_other", kind: "agent" as const, actingFor: bob.id }];
    let shut = "";
    const h = harness({ authorize: (who) => who.id === asks.id, closed: (who, r) => who === other.id && r.id === shut });
    const approver = { kind: "person", id: bob.id };
    shut = (await h.call("tasks.create", { ...newTask({ title: "Send the letter" }), kind: "approve", assigned: approver, approver, source }, GATE)).task.id as string;
    const seen = async (who: Parameters<ReturnType<typeof harness>["call"]>[2]): Promise<string[]> => {
      const out: string[] = [];
      for (const [cap, input] of [["tasks.list", { scope: "all" }], ["tasks.list", { scope: "mine" }], ["tasks.my_work", {}], ["tasks.needs_you", {}], ["tasks.index", { scope: "mine" }], ["tasks.index", { scope: "everyone" }]] as const)
        if (JSON.stringify(await h.call(cap, input, who)).includes(shut)) out.push(`${cap} ${JSON.stringify(input)}`);
      return out;
    };
    assert.ok((await seen(bob)).length >= 4, "the person asked has it");
    assert.ok((await seen(asks)).length > 0, "the agent that asks finds it");
    assert.deepEqual(await seen(other), []);
    await assert.rejects(h.call("tasks.create", { ...newTask({ title: "x" }), parentTaskId: shut }, other), "and it puts nothing under it");
  });
}

test("nobody is made a follower of a request for a yes they could not open", async () => {
  const h = harness({ closed: (who) => who === "usr_fiona" });
  const approver = { kind: "person", id: bob.id };
  const id = (await h.call("tasks.create", { ...newTask({ title: "Send the letter" }), kind: "approve", assigned: approver, approver, source: { kind: "gate", id: "dec_x" } }, GATE)).task.id as string;
  await assert.rejects(h.call("tasks.followers.add", { taskId: id, follower: "usr_fiona" }, bob), (e: { error?: { message: string } }) => /Hand it to them/.test(e.error?.message ?? ""));
  const added = await h.call("tasks.followers.add", { taskId: id, follower: "usr_else" }, bob);
  assert.deepEqual(added.task.followers, ["usr_else"], "whoever may open it can follow it");
});
