// When an automation fails, Vyre makes a task that carries its name. Who may not see the automation does not find that task, its chat or the run, not even in the list of events. Whoever is put on the task sees that one task.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootHour, twoMembers, waitFor } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let a: Person, b: Person;
const key = (): string => globalThis.crypto.randomUUID();
type Obj = Record<string, unknown>;
const call = (who: Person, cap: string, input: Obj): Promise<Obj> => who.call(cap, { ...input, idempotencyKey: key() }) as Promise<Obj>;
const pump = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    await h.d.hooks!.pump();
    await new Promise((s) => setTimeout(s, 100));
  }
};
const idIn = (v: unknown, prefix: string): string => {
  const id = new RegExp(`"(${prefix}_[a-z0-9]+)"`).exec(JSON.stringify(v))?.[1];
  assert.ok(id, `${prefix} in ${JSON.stringify(v).slice(0, 200)}`);
  return id;
};

before(async () => {
  h = await bootHour("automation-failed", { keepDir: true });
  ({ a, b } = (await twoMembers(h)) as { a: Person; b: Person });
}, { timeout: 300_000 });
after(async () => {
  await h?.stop();
});

interface Failed {
  name: string;
  automationId: string;
  runId: string;
  taskId: string;
  threadId: string;
}
async function make(name: string, prepare: (automationId: string) => Promise<void> = async () => undefined): Promise<Failed> {
  const o = h.owner;
  const recordId = idIn(await call(o, "records.create", { type: "contact", fields: { name: "Gone soon" } }), "rec");
  const nodes = [{ id: "n1", key: "records.update", input: { type: "contact", recordId, patch: { name: "x" } } }];
  const automationId = idIn(await call(o, "automations.create", { name, definition: { triggers: [{ key: "manual" }], nodes } }), "aut");
  await prepare(automationId);
  await call(o, "automations.set_enabled", { automationId, enabled: true });
  await call(o, "records.delete", { recordId, type: "contact" });
  await pump();
  const { runId } = (await call(o, "automations.run", { automationId })) as { runId: string };
  const task = await waitFor(async () => {
    await h.d.hooks!.pump();
    const all = (await o.call("tasks.list", { scope: "all" })) as { tasks?: { id: string; title: string; threadId?: string }[] };
    return all.tasks?.find((t) => t.title.includes(name)) ?? null;
  }, 20_000, `the task that ${name} failed`);
  const threadId = idIn(await o.call("tasks.get", { taskId: task.id }), "thr");
  await waitFor(async () => (JSON.stringify(await o.attempt("search.query", { q: name })).includes(task.id) ? true : null), 20_000, "its owner finds it");
  return { name, automationId, runId, taskId: task.id, threadId };
}
/** Every way this person comes across the failure. */
async function finds(who: Person, f: Failed): Promise<string[]> {
  const out: string[] = [];
  for (const [cap, input] of [
    ["tasks.get", { taskId: f.taskId }],
    ["chat.messages.list", { threadId: f.threadId }],
    ["runs.get", { runId: f.runId }],
  ] as const)
    if (((await who.attempt(cap, input)) as { ok: boolean }).ok) out.push(cap);
  for (const [cap, input] of [
    ["tasks.list", { scope: "all" }],
    ["search.query", { q: f.name }],
    ["events.list", { limit: 500 }],
    ["events.since", { after: 0, limit: 1000 }],
  ] as const) {
    const said = JSON.stringify(await who.attempt(cap, input)).replaceAll(`"q":"${f.name}"`, "");
    if ([f.name, f.taskId, f.threadId, f.runId].some((x) => said.includes(x))) out.push(cap);
  }
  return out;
}
const opens = ["tasks.get", "chat.messages.list"];
const withAina = async (automationId: string): Promise<void> => void (await call(h.owner, "automations.followers.add", { automationId, follower: a.personId }));
const restricted = async (id: string): Promise<void> => {
  await call(h.owner, "automations.promote", { automationId: id, confirm: true });
  await call(h.owner, "access.labels.set", { resource: { type: "automation", id }, label: "restricted" });
};

test("a personal automation that failed is there for its owner alone, also after it is given to the team", { timeout: 100_000 }, async () => {
  const f = await make("Quokka payroll");
  for (const way of opens) assert.ok((await finds(h.owner, f)).includes(way), `its owner: ${way}`);
  assert.deepEqual(await finds(b, f), []);
  await call(h.owner, "automations.promote", { automationId: f.automationId, confirm: true });
  await pump();
  assert.equal(((await b.attempt("automations.get", { automationId: f.automationId })) as { ok: boolean }).ok, true, "the automation is the team's now");
  for (const way of [...opens, "runs.get"]) assert.ok(!(await finds(b, f)).includes(way), `what failed while it was personal stays closed: ${way}`);
});

test("one shared with some people is there for them and for nobody else", { timeout: 100_000 }, async () => {
  const f = await make("Numbat bonus", withAina);
  assert.deepEqual(await finds(b, f), []);
  const aina = await finds(a, f);
  for (const way of [...opens, "runs.get"]) assert.ok(aina.includes(way), `Aina was added: ${way}, ${aina.join(", ")}`);
});

test("one of the team that is marked Restricted stays closed to who may not see restricted things", { timeout: 100_000 }, async () => {
  assert.deepEqual(await finds(b, await make("Potoroo audit", restricted)), []);
});

test("one of the whole team is there for everybody", { timeout: 100_000 }, async () => {
  const f = await make("Wombat rota", async (id) => void (await call(h.owner, "automations.promote", { automationId: id, confirm: true })));
  for (const way of [...opens, "runs.get", "tasks.list"]) assert.ok((await finds(b, f)).includes(way), way);
});

test("whoever is put on the task sees that task and its chat, not the automation, until taken off", { timeout: 100_000 }, async () => {
  const f = await make("Bilby invoices");
  // the task stays open until the automation goes through, so there is nothing to open again
  await call(h.owner, "tasks.assign", { taskId: f.taskId, slot: "reviewer", to: { kind: "person", id: b.personId } });
  await pump();
  const has = await finds(b, f);
  for (const way of opens) assert.ok(has.includes(way), `${way}: ${has.join(", ")}`);
  assert.ok(!has.includes("runs.get"), "not the run");
  assert.equal(((await b.attempt("automations.get", { automationId: f.automationId })) as { ok: boolean }).ok, false, "not the automation");
  await call(h.owner, "tasks.assign", { taskId: f.taskId, slot: "reviewer", to: null });
  await pump();
  for (const way of opens) assert.ok(!(await finds(b, f)).includes(way), `taken off: ${way}`);
});

test("a failure from before this version is closed at the first start, and stays so at the second", { timeout: 200_000 }, async () => {
  const f = await make("Dunnart ledger");
  const open = await make("Kookaburra shifts", async (id) => void (await call(h.owner, "automations.promote", { automationId: id, confirm: true })));
  // as it was before: the run and its task straight under the Space
  const rows = h.d.db!.all("SELECT id, type, label, owner_id, parent_id FROM access_resources") as { id: string; type: string; parent_id: string | null }[];
  const space = rows.find((r) => r.type === "space" && r.parent_id === null)!.id;
  for (const id of [f.runId, f.taskId]) {
    const row = rows.find((r) => r.id === id);
    assert.ok(row, id);
    await h.d.log!.append({ type: "resource.created", sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: id, payload: { ...row, parent_id: space } } as never);
  }
  for (const when of ["first", "second"]) {
    await h.restart();
    await pump();
    assert.deepEqual((await finds(b, f)).filter((way) => way !== "events.since" && way !== "events.list"), [], `${when} start`);
    for (const way of opens) assert.ok((await finds(h.owner, f)).includes(way), `its owner, ${when} start: ${way}`);
    for (const way of opens) assert.ok((await finds(b, open)).includes(way), `the team's, ${when} start: ${way}`);
  }
});
