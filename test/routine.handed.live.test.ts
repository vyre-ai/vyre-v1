// A routine that changes hands never runs with words its new owner has not agreed to, and nobody keeps a running routine on an agent they lost. On a real server, by the buttons people press.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { connect, seededDir } from "./memory-live-kit.ts";
import { Month } from "./support/month.ts";

const O = "usr_olivia", N = "usr_noah";
interface Data { agent: { agentId: string }; routine: { routineId: string }; task: { title: string; summary: string } }
interface Said { status: number; data: Data; error?: { code: string; message: string } }
const JOB = { title: "Daily", cron: "0 9 * * *", prompt: "Send the numbers." };

test("a handed-on routine waits for its new owner's press, comes back safely, and stops when they lose the agent", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  const m = new Month(dir, 50);
  let k = 0;
  const as = async (who: string, cap: string, input: object): Promise<Said> => {
    const r = await fetch(`${m.d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `h${++k}`, ...input }),
    });
    const b = (await r.json()) as Omit<Said, "status">;
    return { status: r.status, data: b.data, ...(b.error ? { error: b.error } : {}) };
  };
  const ok = async (who: string, cap: string, input: object): Promise<Data> => {
    const r = await as(who, cap, input);
    assert.equal(r.status, 200, `${cap} as ${who}: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  const until = async <T>(what: string, get: () => T | undefined | false): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      const v = get();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`never happened: ${what}`);
  };
  const row = (id: string) => m.rows<{ ownerId: string; enabled: number; nextRunAt: number | null }>("SELECT ownerId, enabled, nextRunAt FROM agents_routine WHERE id = ?", id)[0];
  const asked = (id: string) => m.rows<{ taskId: string; press: string; ownerId: string }>("SELECT taskId, press, ownerId FROM agents_routine_ask WHERE routineId = ? AND state = 'open'", id)[0];
  await m.start();
  try {
    await connect(m.d);
    // shared with nobody but Noah, so taking that one share back really takes the agent away
    const ann = { id: (await ok(O, "agents.create", { name: "Ann", sharing: "me" })).agent.agentId };
    const share = { resource: { type: "agent", id: ann.id }, subject: { kind: "person", id: N }, level: "use" };
    await ok(O, "access.share", share);
    const routineId = (await ok(O, "agents.routine.save", { agentId: ann.id, ...JOB })).routine.routineId;
    const it = { agentId: ann.id, routineId };
    const hand = () => ok(O, "agents.routine.delegate", { ...it, to: { kind: "person", id: N } });

    // it arrives off, and one item shows all of it
    await hand();
    assert.deepEqual([row(routineId)!.ownerId, row(routineId)!.enabled, row(routineId)!.nextRunAt], [N, 0, null]);
    const first = await until("the item", () => asked(routineId));
    const item = (await ok(N, "tasks.get", { taskId: first.taskId })).task;
    assert.match(item.title, /^Switch on "Daily"\?/);
    assert.match(item.summary, /Send the numbers\./);
    assert.match(item.summary, /Olivia/);
    assert.match(item.summary, /Ann/);

    // the item is Noah's alone: not the owner of the Space, not an admin, and also not once it is over
    const hidden = async (taskId: string, when: string): Promise<void> => {
      for (const who of [O, "usr_adam"]) {
        assert.notEqual((await as(who, "tasks.get", { taskId })).status, 200, `${who} opens it ${when}`);
        const all = JSON.stringify(await ok(who, "tasks.list", { scope: "all" }));
        assert.ok(!all.includes(taskId) && !all.includes("Send the numbers"), `${who} finds it in the list ${when}`);
      }
      assert.equal((await as(N, "tasks.get", { taskId })).status, 200, `Noah reads it ${when}`);
    };
    await hidden(first.taskId, "while it waits");

    // the person who handed it on cannot press for them
    assert.notEqual((await as(O, "tasks.transition", { taskId: first.taskId, to: "done" })).status, 200);
    assert.equal(row(routineId)!.enabled, 0);
    await ok(N, "tasks.transition", { taskId: first.taskId, to: "done" });
    await until("it is on", () => row(routineId)!.enabled === 1 && row(routineId)!.nextRunAt);

    // handed back untouched: as it was
    await ok(N, "agents.routine.delegate", { ...it, undo: true });
    assert.deepEqual([row(routineId)!.ownerId, row(routineId)!.enabled], [O, 1]);

    // handed on and back again before anybody read it: on again, and the item is taken back
    await hand();
    const second = await until("the second item", () => asked(routineId));
    await ok(N, "agents.routine.delegate", { ...it, undo: true });
    assert.equal(row(routineId)!.enabled, 1);
    await until("no item is left", () => m.rows("SELECT id FROM agents_routine_ask WHERE routineId = ?", routineId).length === 0);
    await hidden(second.taskId, "after it was taken back");

    // the holder loses the agent: off, and their item deletes it
    await hand();
    const third = { taskId: (await until("the third item", () => asked(routineId))).taskId };
    // it is his alone: he can not give it away, and nobody else can read it, press it or make it go away
    const adam = "usr_adam";
    assert.match((await as(N, "tasks.assign", { ...third, slot: "assigned", to: { kind: "person", id: adam } })).error!.message, /cannot be passed to anyone else/);
    for (const [cap, input] of [["tasks.get", {}], ["tasks.transition", { to: "done" }], ["tasks.transition", { to: "canceled" }], ["tasks.archive", {}], ["tasks.delete", {}]] as const)
      for (const who of [adam, O]) assert.notEqual((await as(who, cap, { ...third, ...input })).status, 200, `${cap} by ${who}`);
    assert.notEqual((await as(N, "tasks.working_notes.delete", { ...third, key: "person.only" })).status, 200, "and its mark stays");
    assert.equal(asked(routineId)?.taskId, third.taskId);
    await ok(N, "tasks.transition", { ...third, to: "done" });
    await until("on once more", () => row(routineId)!.enabled === 1);
    await ok(O, "access.unshare", { resource: share.resource, subject: share.subject });
    await until("it is off", () => row(routineId)!.enabled === 0);
    const last = await until("the item that offers to delete it", () => asked(routineId));
    assert.equal(last.press, "delete");
    await ok(N, "tasks.transition", { taskId: last.taskId, to: "done" });
    await until("it is gone", () => row(routineId) === undefined);
  } finally {
    await m.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
