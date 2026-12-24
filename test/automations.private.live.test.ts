// A Personal automation is its person's alone: another member cannot see it, its runs or their results, or change it. Sharing it, following it or making it the Space's opens it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { bootHour, twoMembers } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, o: Any, a: Any, b: Any, A: string, runId: string;
const key = (): Any => ({ idempotencyKey: `priv-${++k}` });
const code = async (p: Any, cap: string, input: Any, read = false): Promise<string> => {
  const r = await p.attempt(cap, read ? input : { ...key(), ...input });
  return r.ok ? "ok" : r.error.code;
};
const find = { triggers: [{ key: "manual" }], nodes: [{ id: "n1", key: "records.find", input: { type: "contact" } }] };
const make = async (p: Any, name: string): Promise<string> => {
  const made = await p.call("automations.create", { name, definition: find, ...key() });
  const id = made.automation?.id ?? made.id;
  await p.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  return id;
};
const ended = async (p: Any, id: string): Promise<string> => {
  for (let i = 0; i < 100; i++) {
    await h.d.hooks!.pump();
    const r = await p.call("runs.get", { runId: id });
    const status = r.run?.status ?? r.status;
    if (["succeeded", "failed", "cancelled"].includes(status)) return status;
    await new Promise((s) => setTimeout(s, 100));
  }
  return "not settled";
};
const SEEING = (): Array<[string, Any]> => [
  ["automations.get", { automationId: A }],
  ["automations.versions", { automationId: A }],
  ["runs.get", { runId }],
  ["runs.step_io", { runId, step: "n1" }],
];
const CHANGING = (): Array<[string, Any]> => [
  ["automations.update", { automationId: A, name: "taken" }],
  ["automations.set_enabled", { automationId: A, enabled: false }],
  ["automations.followers.add", { automationId: A, follower: b.personId }],
  ["automations.run", { automationId: A }],
  ["automations.delete", { automationId: A }],
];

before(async () => {
  h = await bootHour("automation-private", { keepDir: true });
  o = h.owner;
  ({ a, b } = await twoMembers(h));
  await o.call("records.create", { type: "contact", fields: { name: "SECRET-ROW" }, ...key() });
  A = await make(o, "Owner reads contacts");
  const run = await o.call("automations.run", { automationId: A, ...key() });
  runId = run.runId;
  assert.equal(await ended(o, runId), "succeeded");
}, { timeout: 300_000 });
after(async () => { await h.stop(); fs.rmSync(h.dir, { recursive: true, force: true }); });

test("another member cannot see a Personal automation or what it did, or change it", { timeout: 100_000 }, async () => {
  const got: string[] = [];
  for (const [cap, input] of SEEING()) {
    const c = await code(b, cap, input, true);
    if (c === "ok") got.push(cap);
  }
  for (const [cap, input] of CHANGING()) if ((await code(b, cap, input)) === "ok") got.push(cap);
  assert.deepEqual(got, []);
  for (const section of ["shared", "personal", "space"]) {
    const list = await b.call("automations.list", { section });
    assert.ok(!JSON.stringify(list).includes("Owner reads contacts"), section);
  }
  const runs = await b.attempt("runs.list", { scope: "subject", subject: { type: "automation", id: A } });
  assert.ok(!runs.ok || (runs.data.runs ?? []).length === 0, JSON.stringify(runs).slice(0, 300));
});

test("the owner keeps it all, and it still runs by itself", { timeout: 100_000 }, async () => {
  for (const [cap, input] of SEEING()) assert.equal(await code(o, cap, input, true), "ok", cap);
  assert.equal(await code(o, "automations.update", { automationId: A, name: "Owner reads contacts" }), "ok");
  const made = await o.call("automations.create", { name: "On a contact", definition: { triggers: [{ key: "record_change", filter: { type: "contact" } }], nodes: find.nodes }, ...key() });
  const id = made.automation?.id ?? made.id;
  await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  await o.call("records.create", { type: "contact", fields: { name: "bait" }, ...key() });
  let run: Any;
  for (let i = 0; i < 100 && !run; i++) {
    await h.d.hooks!.pump();
    run = (await o.call("runs.list", { scope: "subject", subject: { type: "automation", id } })).runs?.[0];
    await new Promise((s) => setTimeout(s, 100));
  }
  assert.ok(run, "the trigger started a run");
  assert.equal(await ended(o, run.id), "succeeded");
  assert.notEqual(await code(b, "runs.get", { runId: run.id }, true), "ok");
});

test("a follower sees it until taken out, and one made for the Space is every member's to see", { timeout: 100_000 }, async () => {
  await o.call("automations.followers.add", { automationId: A, follower: a.personId, ...key() });
  await h.d.hooks!.pump();
  assert.equal(await code(a, "automations.get", { automationId: A }, true), "ok", "follower sees it");
  assert.equal(await code(a, "runs.step_io", { runId, step: "n1" }, true), "ok", "follower sees its runs");
  assert.notEqual(await code(a, "automations.update", { automationId: A, name: "x" }), "ok", "follower cannot change it");
  await o.call("automations.followers.remove", { automationId: A, follower: a.personId, ...key() });
  await h.d.hooks!.pump();
  assert.notEqual(await code(a, "automations.get", { automationId: A }, true), "ok", "removed follower");
  await o.call("automations.promote", { automationId: A, confirm: true, ...key() });
  await h.d.hooks!.pump();
  assert.equal(await code(b, "automations.get", { automationId: A }, true), "ok", "Space automation");
});

test("one made before this was closed is moved into its owner's private place at the next start", { timeout: 200_000 }, async () => {
  const id = await make(o, "Made long ago");
  const run = await o.call("automations.run", { automationId: id, ...key() });
  assert.equal(await ended(o, run.runId), "succeeded");
  // what an earlier build wrote: the automation and its run filed under the Space
  for (const [rid, type] of [[id, "automation"], [run.runId, "run"]] as const) {
    const wrote = await h.d.log.appendResult({
      id: `evt_old_${rid}`, type: "resource.created", sv: 1, trace_id: "c0".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: rid,
      payload: { id: rid, type, parent_id: h.d.space, label: 0, owner_id: o.personId, holds: 0 },
    });
    assert.ok(wrote.ok);
  }
  await h.restart(() => {
    const db = new DatabaseSync(h.d.paths.modules);
    db.prepare("DELETE FROM host_passes WHERE key = 'automations-private'").run();
    db.close();
  });
  await h.d.hooks!.pump();
  assert.notEqual(await code(b, "automations.get", { automationId: id }, true), "ok");
  assert.notEqual(await code(b, "runs.step_io", { runId: run.runId, step: "n1" }, true), "ok");
  assert.equal(await code(o, "runs.step_io", { runId: run.runId, step: "n1" }, true), "ok");
});

test("a personal copy of a Space automation is its copier's alone", { timeout: 100_000 }, async () => {
  const made = await o.call("automations.make_personal_copy", { automationId: A, name: "My copy", ...key() });
  const id = made.automation.id;
  await h.d.hooks!.pump();
  assert.notEqual(await code(b, "automations.get", { automationId: id }, true), "ok");
  assert.notEqual(await code(b, "automations.update", { automationId: id, name: "taken" }), "ok");
  assert.equal(await code(o, "automations.update", { automationId: id, name: "My copy" }), "ok");
});

test("results from before it was given to the Space stay its owner's", { timeout: 200_000 }, async () => {
  const id = await make(o, "Shared later");
  const first = await o.call("automations.run", { automationId: id, ...key() });
  const second = await o.call("automations.run", { automationId: id, ...key() });
  assert.equal(await ended(o, first.runId), "succeeded");
  assert.equal(await ended(o, second.runId), "succeeded");
  await o.call("automations.followers.add", { automationId: id, follower: a.personId, ...key() });
  await o.call("automations.promote", { automationId: id, confirm: true, ...key() });
  await h.d.hooks!.pump();
  assert.equal(await code(b, "automations.get", { automationId: id }, true), "ok", "members see the automation");
  for (const { runId: r } of [first, second]) {
    assert.notEqual(await code(b, "runs.step_io", { runId: r, step: "n1" }, true), "ok", "a member and old results");
    assert.notEqual(await code(a, "runs.step_io", { runId: r, step: "n1" }, true), "ok", "the follower and old results");
    assert.equal(await code(o, "runs.step_io", { runId: r, step: "n1" }, true), "ok", "the owner and old results");
  }
  // sharing one old run opens that one only
  await o.call("access.share", { resource: { type: "run", id: second.runId }, subject: { kind: "person", id: b.personId }, level: "view", ...key() });
  await h.d.hooks!.pump();
  assert.equal(await code(b, "runs.step_io", { runId: second.runId, step: "n1" }, true), "ok", "the one shared");
  assert.notEqual(await code(b, "runs.step_io", { runId: first.runId, step: "n1" }, true), "ok", "not the others");
  const next = await o.call("automations.run", { automationId: id, ...key() });
  await ended(o, next.runId);
  assert.equal(await code(b, "runs.get", { runId: next.runId }, true), "ok", "new runs are the Space's");
});

test("nobody puts a run into an automation they cannot see", { timeout: 100_000 }, async () => {
  const id = await make(o, "Closed to others");
  const r = await b.attempt("runs.start", { kind: "automation", owner: b.personId, subject: { type: "automation", id }, ...key() });
  assert.ok(!r.ok, JSON.stringify(r).slice(0, 200));
});

test("nobody takes the next run of an automation by using its key first", { timeout: 100_000 }, async () => {
  const id = await make(o, "Next run is mine");
  const taken = await b.call("runs.start", { kind: "automation", owner: b.personId, idempotencyKey: `run:${id}:next` });
  const mine = await o.call("automations.run", { automationId: id, idempotencyKey: "next" });
  assert.notEqual(mine.runId, taken.runId, "the owner gets a run of their own");
  assert.equal(await ended(o, mine.runId), "succeeded");
  assert.notEqual(await code(b, "runs.step_io", { runId: mine.runId, step: "n1" }, true), "ok");
  const again = await b.call("runs.start", { kind: "automation", owner: b.personId, idempotencyKey: `run:${id}:next` });
  assert.equal(again.runId, taken.runId, "the same person repeating their own request gets the same run");
});
