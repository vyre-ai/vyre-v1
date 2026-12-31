// A routine never runs with words its owner has not seen, and nobody keeps a running routine on an agent they may no longer use.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers, hostCalls, periodic } from "../impl.ts";
import { DANA, MAYA, assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

interface Out { agent: { agentId: string }; routine: { routineId: string } & Record<string, unknown>; started?: boolean }
interface Item { title: string; summary: string; assigned: { kind: string; id: string }; [k: string]: unknown }
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: object) => Promise<Out>>;
const JOB = { title: "Morning digest", cron: "0 9 * * *", prompt: "Summarise the intake." };
const HOST = { kind: "service", id: "svc_host" } as unknown as Harness["ctx"]["principal"];
const TO_MAYA = { to: { kind: "person", id: MAYA } };
let n = 0;

async function setup() {
  const hn = harness();
  const make = async (name: string): Promise<string> =>
    (await h["agents.create"]!(hn.ctx, { name, role: "Use me.", idempotencyKey: `c${++n}` })).agent.agentId;
  const id = await make("Intake"), other = await make("Billing");
  const maya = hn.person(MAYA);
  // the server's own pass after every change, as the host runs it on agent.routine_changed
  const items_ = () => consumers["agents.routine_items"].run(hn.as(HOST));
  const save = async (over: object = {}, ctx = hn.ctx) => {
    const out = await h["agents.routine.save"]!(ctx, { agentId: id, ...JOB, idempotencyKey: `s${++n}`, ...over });
    await items_();
    return out;
  };
  const routineId = (await save()).routine.routineId;
  const hand = async (over: object, ctx = hn.ctx) => {
    const input = { agentId: id, routineId, ...over };
    assert.deepEqual(contractErrors("agents.routine.delegate", "in", input), []);
    const out = await h["agents.routine.delegate"]!(ctx, input);
    assert.deepEqual(contractErrors("agents.routine.delegate", "out", out), []);
    await items_();
    return out.routine;
  };
  const row = () => hn.rows("SELECT * FROM agents_routine WHERE id = ?", routineId)[0]!;
  const wakeOn = () => [...hn.world.wakes.values()].some((w) => w.owner.id === routineId && w.active && !w.cancelled);
  const items = () => hn.world.calls.filter((c) => c.cap === "tasks.create").map((c) => c.input as Item);
  const lastTask = () => String(hn.rows("SELECT taskId FROM agents_routine_ask WHERE routineId = ? AND state = 'open'", routineId)[0]?.["taskId"]);
  const press = (by: object, to = "done", taskId = lastTask()) =>
    consumers["agents.routine_ask"].run(hn.as(HOST), { name: "task.transitioned", payload: { taskId, to, movedBy: by } });
  const sweep = () => periodic["agents.routines_lost"].run(hn.as(HOST));
  // the server sees no agents, so this is what it hears when it asks for itself (test/routine.handed.live.test.ts found it)
  hn.world.answer("scheduler.can_hold", () => ({ ok: false, reasons: ["agent_missing"] }));
  const lose = () => {
    hn.mayAnswers((p) => p !== MAYA);
  };
  const status = (now: string) => {
    hn.world.answer("access.principals.get", (i) => {
      const { id } = i["principal"] as { id: string };
      return { principal: { id, kind: "person", name: id, status: id === MAYA ? now : "active", roles: [] } };
    });
  };
  hn.clear();
  return { status, hn, id, other, maya, routineId, save, hand, row, wakeOn, items, press, sweep, lastTask, lose };
}

test("a routine arrives switched off, and one item shows its new holder all of it", async () => {
  const s = await setup();
  assert.equal((await s.hand(TO_MAYA)).enabled, false);
  assert.equal(s.wakeOn(), false, "nothing is due any more");
  const [item, ...more] = s.items();
  assert.equal(more.length, 0);
  assert.ok(item);
  assert.deepEqual(item.assigned, { kind: "person", id: MAYA });
  for (const words of [JOB.prompt, "Intake"]) assert.ok(item.summary.includes(words), words);
  const { opts } = s.hn.world.calls.find((c) => c.cap === "tasks.create")!;
  assert.deepEqual(opts, { madeFrom: [s.routineId, s.id] }, "the item says whose words it repeats, so a stranger's keep their warning");
  assert.deepEqual(assertEventsConform(s.hn), []);
});

test("the new holder switches it on from the item; nobody else's press does", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.press({ kind: "person", id: DANA });
  await s.press({ kind: "agent", id: "agt_x", actingFor: MAYA });
  assert.equal(s.row()["enabled"], 0);
  await s.press({ kind: "person", id: MAYA });
  assert.equal(s.row()["enabled"], 1);
  assert.equal(s.wakeOn(), true);
  assert.equal(s.row()["ownerId"], MAYA);
});

test("leaving it off in the item keeps it off", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.press({ kind: "person", id: MAYA }, "canceled");
  assert.equal(s.row()["enabled"], 0);
});

test("an item that is behind the truth switches nothing on", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  const old = s.lastTask();
  await s.save({ routineId: s.routineId, prompt: "New words.", enabled: false }, s.maya);
  assert.ok(s.hn.world.calls.some((c) => c.cap === "tasks.withdraw" && (c.input as { taskId?: string }).taskId === old));
  await s.press({ kind: "person", id: MAYA }, "done", old);
  assert.equal(s.row()["enabled"], 0);
});

test("the item switches nothing on for a holder who may no longer use the agent", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  s.lose();
  await s.press({ kind: "person", id: MAYA });
  assert.equal(s.row()["enabled"], 0);
});

test("handed back untouched it is as it was: on stays on, off stays off", async () => {
  for (const enabled of [true, false]) {
    const s = await setup();
    await s.save({ routineId: s.routineId, enabled });
    await s.hand(TO_MAYA);
    const back = await s.hand({ undo: true }, s.maya);
    assert.deepEqual([back.ownerId, back.enabled], [DANA, enabled]);
    assert.equal(s.wakeOn(), enabled);
    assert.equal(s.items().length, 1, "nothing to read, so no item for Dana");
  }
});

test("a holder who switched it on and off again hands it back off", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.save({ routineId: s.routineId, enabled: true }, s.maya);
  await s.save({ routineId: s.routineId, enabled: false }, s.maya);
  assert.equal((await s.hand({ undo: true }, s.maya)).enabled, false);
});

test("handed back changed it is off, the item says what changed, and switching it on needs the right to change the agent", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.save({ routineId: s.routineId, prompt: "MAYAS WORDS", enabled: true }, s.maya);
  assert.equal((await s.hand({ undo: true }, s.maya)).enabled, false);
  assert.equal(s.wakeOn(), false);
  const item = s.items().at(-1)!;
  assert.deepEqual(item.assigned, { kind: "person", id: DANA });
  for (const words of ["MAYAS WORDS", JOB.prompt]) assert.ok(item.summary.includes(words), words);
  // Dana may only use the agent now: Maya's words do not start, not from the item and not from the page, but her own do
  s.hn.allowOnly((a) => a.level !== "edit");
  s.hn.mayAnswers((_p, level) => level !== "edit");
  await s.press({ kind: "person", id: DANA });
  assert.equal(s.row()["enabled"], 0);
  assert.equal(await failure(() => s.save({ routineId: s.routineId, prompt: "MAYAS WORDS" })), "permission.no_grant");
  await s.save({ routineId: s.routineId, prompt: "MAYAS WORDS", enabled: false });
  assert.equal(await failure(() => s.save({ routineId: s.routineId, prompt: "MAYAS WORDS" })), "permission.no_grant", "saving it off did not make it hers");
  await s.save({ routineId: s.routineId });
  assert.equal(s.row()["enabled"], 1);
});

test("a hand-over made before this was remembered comes back off", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  s.hn.db.run("DELETE FROM agents_routine_was");
  assert.equal((await s.hand({ undo: true }, s.maya)).enabled, false);
});

test("it cannot go back to somebody who is no longer in the Space", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  s.hn.world.answer("scheduler.can_hold", () => ({ ok: false, reasons: ["not_in_space"] }));
  assert.equal(await failure(() => s.hand({ undo: true }, s.maya)), "validation.precondition_failed");
  assert.equal(s.row()["ownerId"], MAYA);
});

test("a routine goes only to an agent its holder may change", async () => {
  const s = await setup();
  s.hn.allowOnly((a, r) => a.level !== "edit" || r.id !== s.other);
  assert.equal(await failure(() => s.hand({ to: { kind: "agent", id: s.other } })), "permission.no_grant");
  assert.equal(s.row()["agentId"], s.id);
});

test("whoever loses the agent has no running routine on it, and may delete it from the item", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.save({ routineId: s.routineId }, s.maya);
  assert.deepEqual(await s.sweep(), []);
  s.lose();
  assert.deepEqual(await s.sweep(), [s.routineId]);
  assert.deepEqual([s.row()["enabled"], s.wakeOn()], [0, false]);
  assert.deepEqual(await s.sweep(), [], "told once");
  assert.deepEqual(s.items().at(-1)!.assigned, { kind: "person", id: MAYA });
  await s.press({ kind: "person", id: DANA });
  assert.ok(s.row());
  await s.press({ kind: "person", id: MAYA });
  assert.equal(s.row(), undefined);
});

test("while the server re-checks access it says no for everybody, and no routine is switched off for that", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.press({ kind: "person", id: MAYA });
  s.hn.mayAnswers(() => false);
  const host = { ...s.hn.as(HOST), authorize: () => { throw new Error("Access is being re-checked"); } };
  assert.deepEqual(await periodic["agents.routines_lost"].run(host as never), []);
  assert.equal(s.row()["enabled"], 1);
});

test("a routine of somebody who lost the agent does not start when its time comes before the clean-up", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.press({ kind: "person", id: MAYA });
  s.hn.mayAnswers(() => false);
  s.hn.advance(2 * 86_400_000);
  const due = String(s.row()["nextRunAt"]);
  const out = await h["agents.routine.fire"]!(s.hn.as(HOST), { routineId: s.routineId, dueKey: due });
  assert.equal(out.started, false);
  assert.equal(s.row()["enabled"], 0);
});

test("whoever may change the agent can delete a routine its holder lost, and no other", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  const del = (ctx = s.hn.ctx) => h["agents.routine.delete"]!(ctx, { agentId: s.id, routineId: s.routineId });
  assert.equal(await failure(() => del()), "validation.not_found", "Maya still holds it");
  s.lose();
  s.hn.allowOnly((a) => a.level !== "edit");
  assert.equal(await failure(() => del()), "validation.not_found", "Dana may not change the agent");
  s.hn.allowOnly(() => true);
  await del();
  assert.equal(s.row(), undefined);
});

test("a routine that moves because its owner leaves waits, off, for the new owner to read it and switch it on", async () => {
  const s = await setup();
  assert.deepEqual([s.row()["enabled"], s.wakeOn()], [1, true]);
  const moved = await hostCalls["agents.reassign_owned"](s.hn.ctx as never, { person: DANA, kind: "routines", action: "reassign", to: MAYA });
  await consumers["agents.routine_items"].run(s.hn.as(HOST));
  assert.equal(moved, 1);
  assert.deepEqual([s.row()["ownerId"], s.row()["enabled"], s.wakeOn()], [MAYA, 0, false]);
  assert.equal(s.items().length, 1);
  assert.deepEqual(s.items()[0]!.assigned, { kind: "person", id: MAYA });
  assert.match(JSON.stringify(s.items()[0]), /Summarise the intake\./);
  await s.press({ kind: "person", id: MAYA });
  assert.deepEqual([s.row()["enabled"], s.wakeOn()], [1, true]);
});

test("somebody who left gets no item about their routine, and one they had is taken back", async () => {
  const left = { payload: { personId: MAYA } };
  const s = await setup();
  await s.hand(TO_MAYA);
  const open = s.lastTask();
  await consumers["agents.person_left"].run(s.hn.as(HOST), left); // at once, not with the next pass
  assert.ok(s.hn.world.calls.some((c) => c.cap === "tasks.withdraw" && (c.input as { taskId?: string }).taskId === open));

  // access goes first, the news that they left comes after it
  const l = await setup();
  await l.hand(TO_MAYA);
  await l.press({ kind: "person", id: MAYA });
  const before = l.items().length;
  l.lose();
  l.status("suspended"); // leaving locks a person out first and removes them a moment later
  await l.sweep();
  await consumers["agents.person_left"].run(l.hn.as(HOST), left);
  await l.sweep();
  assert.equal(l.row()["enabled"], 0);
  assert.equal(l.items().length, before);
});

test("somebody who is suspended for a while finds their routine as it was, and nobody may delete it meanwhile", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.press({ kind: "person", id: MAYA });
  const before = s.items().length;
  s.lose();
  s.status("suspended");
  assert.deepEqual(await s.sweep(), []);
  s.hn.advance(2 * 86_400_000);
  const out = await h["agents.routine.fire"]!(s.hn.as(HOST), { routineId: s.routineId, dueKey: String(s.row()["nextRunAt"]) });
  assert.equal(out.started, false, "it does not run while they are locked out");
  assert.ok(Number(s.row()["nextRunAt"]) > s.hn.ctx.now(), "that time passes, and the next one is planned");
  assert.equal(await failure(() => h["agents.routine.delete"]!(s.hn.ctx, { agentId: s.id, routineId: s.routineId })), "validation.not_found");
  assert.deepEqual([s.row()["enabled"], s.items().length], [1, before]);
  // back, and still without the agent: now it is really lost
  s.status("active");
  assert.deepEqual(await s.sweep(), [s.routineId]);
});

test("a suspended person's jobs start no run, also not on an agent of their own", async () => {
  const s = await setup();
  let started = 0;
  s.hn.world.answer("runs.start", () => ({ runId: `run_w${++started}` }));
  await s.hand(TO_MAYA);
  await s.press({ kind: "person", id: MAYA }); // she may still use the agent: only her own standing stops it
  const fire = async () => {
    s.hn.advance(2 * 86_400_000);
    return h["agents.routine.fire"]!(s.hn.as(HOST), { routineId: s.routineId, dueKey: String(s.row()["nextRunAt"]) });
  };
  s.status("suspended");
  assert.equal((await fire()).started, false);
  assert.deepEqual([started, s.row()["enabled"]], [0, 1]);
  assert.ok(Number(s.row()["nextRunAt"]) > s.hn.ctx.now(), "the next time is planned");
  s.status("active");
  assert.equal((await fire()).started, true, "back: it runs again");
  assert.equal(started, 1);
});

test("a routine that came back changed and is handed on again still comes back with an item", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.save({ routineId: s.routineId, prompt: "MAYAS WORDS" }, s.maya);
  await s.hand({ undo: true }, s.maya);
  await s.hand(TO_MAYA);
  assert.doesNotMatch(s.items().at(-1)!.summary, /handed this routine back/);
  const before = s.items().length;
  assert.equal((await s.hand({ undo: true }, s.maya)).enabled, false);
  assert.equal(s.items().length, before + 1);
  for (const words of ["MAYAS WORDS", JOB.prompt]) assert.ok(s.items().at(-1)!.summary.includes(words), words);
});

test("a waiting routine that moves to another agent gets an item that names that agent, and still waits when it moves back", async () => {
  const s = await setup();
  await s.hand(TO_MAYA);
  await s.save({ routineId: s.routineId, prompt: "MAYAS WORDS" }, s.maya);
  await s.hand({ undo: true }, s.maya);
  const old = s.lastTask();
  await s.hand({ to: { kind: "agent", id: s.other } });
  assert.notEqual(s.lastTask(), old);
  assert.match(s.items().at(-1)!.summary, /Billing/);
  const back = await h["agents.routine.delegate"]!(s.hn.ctx, { agentId: s.other, routineId: s.routineId, undo: true });
  await consumers["agents.routine_items"].run(s.hn.as(HOST));
  assert.equal(back.routine["enabled"], false);
  assert.match(s.items().at(-1)!.summary, /Intake/);
  assert.match(s.items().at(-1)!.summary, /MAYAS WORDS/);
  await s.press({ kind: "person", id: DANA });
  assert.equal(s.row()["enabled"], 1);
});

test("the server stopped while the item was being made: it still comes, and only one", async () => {
  const stopped = () => {
    throw Object.assign(new Error("may have run"), { error: { code: "validation.precondition_failed", details: { reason: "may_have_taken_effect" } } });
  };
  for (const there of [false, true]) {
    const s = await setup();
    const keys = new Set<string>();
    const kept: Array<Record<string, unknown>> = [];
    let first = true;
    s.hn.world.answer("tasks.create", (i) => {
      const key = String(i["idempotencyKey"]);
      if (keys.has(key)) stopped();
      keys.add(key);
      const id = `tsk_cut${kept.length}`;
      if (!first || there) kept.push({ id, state: "todo", source: i["source"], createdBy: "svc_host" });
      if (first) {
        first = false;
        throw new Error("the power went");
      }
      return { task: { id } };
    });
    s.hn.world.answer("tasks.list", () => ({ tasks: kept }));
    await s.hand(TO_MAYA);
    assert.equal(s.lastTask(), "undefined", "not known yet");
    await Promise.all([s.sweep(), s.sweep()]);
    await s.sweep();
    assert.equal(kept.length, 1, there ? "it was there already" : "it is made now");
    assert.equal(s.lastTask(), kept[0]!["id"]);
  }
});
