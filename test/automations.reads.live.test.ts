// A Space automation reads only the lists its steps name, as the person who turned it on. What a run read is shown only to people who may read it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { bootHour, join, twoMembers } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, o: Any, b: Any, admin: Any, A: string;
const key = (): Any => ({ idempotencyKey: `reads-${++k}` });
const find = (type: string): Any => ({ triggers: [{ key: "manual" }], nodes: [{ id: "n1", key: "records.find", input: { type } }] });
const audience = async (to: string): Promise<void> => {
  await o.call("access.audience_set", { resource: { type: "record_type", id: "contact" }, audience: to, ...key() });
  await h.d.hooks!.pump();
};
const enable = (p: Any, enabled: boolean): Promise<unknown> => p.call("automations.set_enabled", { automationId: A, enabled, ...key() });
const ran = async (): Promise<{ id: string; status: string; text: string }> => {
  const run = await o.call("automations.run", { automationId: A, ...key() });
  for (let i = 0; i < 100; i++) {
    await h.d.hooks!.pump();
    const r = await o.call("runs.get", { runId: run.runId });
    const status = r.run?.status ?? r.status;
    if (["succeeded", "failed", "cancelled"].includes(status)) return { id: run.runId, status, text: JSON.stringify(r) };
    await new Promise((s) => setTimeout(s, 100));
  }
  throw new Error("the run did not settle");
};
const rows = async (p: Any, id: string): Promise<string> => JSON.stringify(await p.call("runs.step_io", { runId: id, step: "n1" }));

before(async () => {
  h = await bootHour("automation-reads");
  o = h.owner;
  ({ b } = await twoMembers(h));
  // a second admin, who can turn a Space automation on
  const roles = (await o.call("access.roles.list")).roles as { id: string; name: string }[];
  admin = h.person("Chen", "chen", "chen@firm.test", "chen horse battery staple 9");
  const inv = await o.call("members.invites.create", { role: roles.find((r) => r.name === "Admin")!.id, email: admin.email });
  await join(h, admin, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
  await o.call("records.create", { type: "contact", fields: { name: "SECRET-ROW" }, ...key() });
  const made = await o.call("automations.create", { name: "Who is there", definition: find("contact"), ...key() });
  A = made.automation?.id ?? made.id;
  await o.call("automations.promote", { automationId: A, confirm: true, ...key() });
  await enable(o, true);
}, { timeout: 300_000 });
after(async () => {
  await h.stop();
  fs.rmSync(h.dir, { recursive: true, force: true });
});

test("the move to the Space and the automation both say which lists it reads, before anybody confirms", { timeout: 100_000 }, async () => {
  const made = await o.call("automations.create", { name: "Mine first", definition: find("contact"), ...key() });
  const id = made.automation?.id ?? made.id;
  assert.deepEqual((await o.call("automations.preview_promote", { automationId: id })).diff.reads, ["contact"]);
  assert.deepEqual((await o.call("automations.get", { automationId: A })).reads, ["contact"]);
});

test("a Space automation reads the list its step names, as whoever turned it on", { timeout: 100_000 }, async () => {
  const run = await ran();
  assert.equal(run.status, "succeeded", run.text);
  assert.match(await rows(o, run.id), /SECRET-ROW/);
  assert.match(await rows(b, run.id), /SECRET-ROW/, "a member who may read the list sees what was read");
});

test("somebody who may not read the list sees that it ran, not what it read", { timeout: 100_000 }, async () => {
  const run = await ran();
  await audience("added");
  const seen = await b.call("runs.get", { runId: run.id });
  assert.equal(seen.run?.status ?? seen.status, "succeeded");
  const shut = await b.attempt("runs.step_io", { runId: run.id, step: "n1" });
  assert.equal(shut.ok, false);
  assert.match(shut.error.message, /records you cannot see/);
  assert.doesNotMatch(JSON.stringify(shut), /SECRET-ROW/);
  assert.doesNotMatch(JSON.stringify(seen), /SECRET-ROW/);
  assert.match(await rows(o, run.id), /SECRET-ROW/);
  await audience("space");
});

test("it stops in plain words when whoever turned it on may no longer act", { timeout: 200_000 }, async () => {
  await enable(o, false);
  await enable(admin, true);
  assert.equal((await ran()).status, "succeeded");
  await o.call("members.suspend", { personId: admin.personId, ...key() });
  await h.d.hooks!.pump();
  const run = await ran();
  assert.equal(run.status, "failed", run.text);
  assert.match(run.text, /can no longer see|no longer a member/);
  await enable(o, false);
  await enable(o, true);
  assert.equal((await ran()).status, "succeeded", "somebody else turned it on again");
});

test("a record that set a run off is shown only to people who may read it, also when a step only wrote its name", { timeout: 200_000 }, async () => {
  const made = await o.call("automations.create", {
    name: "Who came in",
    definition: {
      triggers: [{ key: "record_change", config: {}, filter: { type: "contact", op: "created" } }],
      nodes: [{ id: "n1", key: "records.find", input: { type: "company" } }],
    },
    ...key(),
  });
  const id = made.automation?.id ?? made.id;
  await o.call("automations.promote", { automationId: id, confirm: true, ...key() });
  await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  await o.call("records.create", { type: "contact", fields: { name: "STARTED-BY-THIS" }, ...key() });
  let runId: string | undefined;
  for (let i = 0; i < 100 && !runId; i++) {
    await h.d.hooks!.pump();
    const list = await o.call("runs.list", { scope: "subject", subject: { type: "automation", id } });
    runId = list.runs.find((r: Any) => ["succeeded", "failed", "waiting"].includes(r.status))?.id;
    if (!runId) await new Promise((s) => setTimeout(s, 100));
  }
  assert.ok(runId, "the new contact set it off");
  assert.match(await rows(b, runId), /company/);
  await audience("added");
  const shut = await b.attempt("runs.step_io", { runId, step: "n1" });
  assert.equal(shut.ok, false, JSON.stringify(shut));
  assert.match(await rows(o, runId), /company/);
  await audience("space");
});

test("a switched off automation borrows nobody: a run and a repeated run read nothing, a test reads as the tester", { timeout: 200_000 }, async () => {
  const first = await ran();
  assert.equal(first.status, "succeeded", first.text);
  await enable(o, false);
  assert.equal((await ran()).status, "failed");
  const again = await o.attempt("runs.replay", { runId: first.id, version: "current", ...key() });
  if (again.ok) {
    const text = await settled(o, again.data.runId);
    assert.equal((await o.call("runs.get", { runId: again.data.runId })).run.status, "failed", text);
  }
  const tested = await o.call("automations.test", { automationId: A, ...key() });
  await settled(o, tested.runId);
  assert.match(await rows(o, tested.runId), /SECRET-ROW/);
  await enable(o, true);
});

const telling = (type: string): Any => ({
  triggers: [{ key: "manual" }],
  nodes: [
    { id: "n1", key: "records.find", input: { type } },
    { id: "n2", key: "stop", input: { outcome: "failed", message: "found {{steps.n1.out.rows}} of {{steps.n1.out.count}}" } },
  ],
});
const settled = async (p: Any, runId: string): Promise<string> => {
  for (let i = 0; i < 100; i++) {
    await h.d.hooks!.pump();
    const r = await p.call("runs.get", { runId });
    if (["succeeded", "failed", "cancelled", "stopped"].includes(r.run.status)) return JSON.stringify([r, await p.call("runs.steps", { runId })]);
    await new Promise((s) => setTimeout(s, 100));
  }
  throw new Error("the run did not settle");
};

test("somebody who may edit it but not read the list gets no rows: by testing a draft, by changing it while off, or from the failure message", { timeout: 200_000 }, async () => {
  const made = await o.call("automations.create", { name: "Shared one", definition: find("contact"), ...key() });
  const id = made.automation?.id ?? made.id;
  await o.call("automations.promote", { automationId: id, confirm: true, ...key() });
  await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  await o.call("access.share", { resource: { type: "automation", id }, subject: { kind: "person", id: b.personId }, level: "edit", ...key() });
  await audience("added");
  const version = (await b.call("automations.get", { automationId: id })).automation.version;
  await b.call("automations.draft.save", { automationId: id, definition: telling("contact"), expectedVersion: version, ...key() });
  const drafted = await b.call("automations.test", { automationId: id, draft: true, ...key() });
  assert.doesNotMatch(await settled(b, drafted.runId), /SECRET-ROW/);
  await b.call("automations.set_enabled", { automationId: id, enabled: false, ...key() });
  await b.call("automations.update", { automationId: id, definition: telling("contact"), ...key() });
  assert.equal((await o.call("automations.get", { automationId: id })).automation.runsAs, undefined, "a change while off ends the old permission");
  for (const cap of ["automations.test", "automations.run"]) {
    const run = await b.attempt(cap, { automationId: id, ...key() });
    if (run.ok) assert.doesNotMatch(await settled(b, run.data.runId), /SECRET-ROW/, cap);
  }
  // the owner turns it on again and its failure message holds the rows: the message is not a second way out
  await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  const run = await o.call("automations.run", { automationId: id, ...key() });
  assert.doesNotMatch(await settled(b, run.runId), /SECRET-ROW/);
  assert.doesNotMatch(JSON.stringify(await o.call("runs.get", { runId: run.runId })), /SECRET-ROW/);
  await audience("space");
});

test("a shared automation runs its other steps under its own name, and that name still writes nothing it was not given", { timeout: 200_000 }, async () => {
  const shared = async (name: string, node: Any): Promise<{ status: string; text: string }> => {
    const made = await o.call("automations.create", { name, definition: { triggers: [{ key: "manual" }], nodes: [node] }, ...key() });
    const id = made.automation?.id ?? made.id;
    await o.call("automations.promote", { automationId: id, confirm: true, ...key() });
    await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
    const run = await o.call("automations.run", { automationId: id, ...key() });
    const text = await settled(o, run.runId);
    return { status: (await o.call("runs.get", { runId: run.runId })).run.status, text };
  };
  const stop = await shared("Just stops", { id: "n1", key: "stop", input: { outcome: "succeeded", message: "done here" } });
  assert.equal(stop.status, "succeeded", stop.text);
  const write = await shared("Writes", { id: "n1", key: "records.create", input: { type: "company", fields: { name: "NOT-GIVEN" } } });
  assert.notEqual(write.status, "succeeded", write.text);
  assert.doesNotMatch(JSON.stringify(await o.call("records.query", { type: "company" })), /NOT-GIVEN/);
});

test("one word of a contact handed to a second automation is as closed as the contact", { timeout: 200_000 }, async () => {
  const follow = async (name: string, nodes: Any[]): Promise<string> => {
    const made = await o.call("automations.create", { name, definition: { triggers: [{ key: "manual" }], nodes }, ...key() });
    const id = made.automation?.id ?? made.id;
    await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
    await o.call("automations.followers.add", { automationId: id, follower: b.personId, ...key() });
    return id;
  };
  const second = await follow("Takes a name", [{ id: "n1", key: "transform", input: { value: "{{ trigger.input }}", mapping: { who: "who" } } }]);
  const first = await follow("Hands a name on", [
    { id: "n0", key: "records.find", input: { type: "contact" }, next: ["n2"] },
    { id: "n2", key: "call_automation", input: { automationId: second, trigger: "manual", payload: { input: { who: "{{ steps.n0.out.rows[0].fields.name }}" } } } },
  ]);
  const run = await o.call("automations.run", { automationId: first, ...key() });
  await settled(o, run.runId);
  const child = (await o.call("runs.list", { scope: "subject", subject: { type: "automation", id: second } })).runs[0].id as string;
  await settled(o, child);
  const word = JSON.parse(await rows(o, child));
  assert.match(JSON.stringify(word), /SECRET-ROW|STARTED-BY-THIS/, "the owner sees the name that was handed on");
  assert.deepEqual(JSON.parse(await rows(b, child)), word, "so does a colleague who may read the contacts");
  await audience("added");
  const shut = await b.attempt("runs.step_io", { runId: child, step: "n1" });
  await audience("space");
  assert.equal(shut.ok, false, JSON.stringify(shut));
  assert.match(shut.error.message, /records you cannot see/);
});
