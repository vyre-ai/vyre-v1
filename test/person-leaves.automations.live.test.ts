// The automations of somebody who leaves or is removed: they get a new owner who can really open, change, run and delete them, and none of them starts working with the new owner's rights before that person turns it on.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { api, ok } from "./member-key-kit.ts";
import { boot, seededDir } from "./memory-live-kit.ts";
import { breaks, live as liveOf, repaired, world, type World } from "./support/person-leaves-world.ts";

// every reading is later than the one before, as on a slow computer: the order of a list may not depend on it
let ticks = 0;
const clock = { now: () => Date.now() + ++ticks };
const live = (name: string, run: Parameters<typeof liveOf>[1]) => liveOf(name, run, clock);
const FIND = { id: "n1", key: "records.find", input: { type: "contact" } };
const ADD = { id: "n1", key: "records.create", input: { type: "contact", fields: { name: "From outside" } } };
type Made = { daily: string; hook: string; form: string; shared: string; reads: string; url: string; oldRun: string };

async function make(d: Daemon, token: string, name: string, trigger: object, node: object): Promise<string> {
  const made = await ok(d, token, "automations.create", { name, definition: { triggers: [trigger], nodes: [node] } });
  return String(made.automation.id);
}
const on = (d: Daemon, token: string, automationId: string) => ok(d, token, "automations.set_enabled", { automationId, enabled: true });

/** Dana's own: one by the clock, one behind a web address, one behind a form. Two of the Space's that are Dana's: one only adds a row, one reads a list as Dana. All are on. */
async function danas(d: Daemon, w: World): Promise<Made> {
  const t = w.dana.token;
  const form = (await ok(d, d.token, "forms.create", { name: "Contact us", recordType: "contact", kind: "public" })).form;
  await ok(d, d.token, "forms.fields_set", { formId: form.formId, fields: [{ field: "name", mode: "ask" }] });
  await ok(d, d.token, "forms.publish", { formId: form.formId });
  const daily = await make(d, t, "Daily list", { key: "schedule", filter: { cron: "0 9 * * *" } }, FIND);
  const hook = await make(d, t, "From the shop", { key: "webhook" }, ADD);
  const formed = await make(d, t, "From the form", { key: "form_submit", filter: { formId: form.formId } }, ADD);
  const space: string[] = [];
  for (const [name, node] of [["Shared add", ADD], ["Shared read", FIND]] as const) {
    const id = await make(d, d.token, name, { key: "webhook" }, node);
    await ok(d, d.token, "automations.promote", { automationId: id, confirm: true, ownerId: w.dana.personId });
    await ok(d, d.token, "access.share", { resource: { type: "automation", id }, subject: { kind: "person", id: w.dana.personId }, level: "manage" });
    space.push(id);
  }
  for (const id of [daily, hook, formed, ...space]) await on(d, t, id);
  const oldRun = String((await ok(d, t, "automations.run", { automationId: daily })).runId);
  await d.hooks?.pump?.();
  assert.equal((await api(d, t, "runs.get", { runId: oldRun })).status, 200, "Dana sees what it did");
  const { url } = await ok(d, t, "automations.webhook_url.get", { automationId: hook });
  return { daily, hook, form: formed, shared: space[0]!, reads: space[1]!, url: String(url), oldRun };
}
const row = (w: World, id: string) => {
  const r = w.rows("SELECT owner_id, status, runs_as FROM automations_defs WHERE id = ?", id)[0]!;
  return [r["owner_id"], r["status"], r["runs_as"] ?? null];
};
const post = async (d: Daemon, url: string, key: string): Promise<boolean> =>
  (await fetch(`${d.url}${new URL(url, d.url).pathname}`, { method: "POST", body: "{}", headers: { "content-type": "application/json", "idempotency-key": key } })).ok;

type Told = { title: string; summary?: string; state: string };
async function told(d: Daemon, token: string): Promise<Told[]> {
  await d.hooks?.pump?.();
  const { tasks } = (await ok(d, token, "tasks.list", { scope: "mine", limit: 200 })) as { tasks: Told[] };
  return tasks.filter((t) => /automations are yours now/.test(t.title));
}
const lines = (t: Told | undefined): string[] => (t?.summary ?? "").split("\n");

/** What has to be true once they are gone, whichever way they went. */
async function handedOver(d: Daemon, w: World, m: Made, to: { personId: string; token: string }): Promise<void> {
  await d.hooks?.pump?.();
  const now = Object.fromEntries((["daily", "hook", "form", "shared", "reads"] as const).map((k) => [k, row(w, m[k])]));
  assert.deepEqual(now, {
    daily: [to.personId, "paused", null],
    hook: [to.personId, "paused", null],
    form: [to.personId, "paused", null],
    shared: [to.personId, "on", null],
    reads: [to.personId, "paused", null],
  });
  assert.equal(await post(d, m.url, "while-off"), false, "the web address starts nothing while it is off");
  const [task, ...more] = await told(d, to.token);
  assert.equal(more.length, 0, "one task, not one for each");
  assert.match(String(task?.title), /^dana.* left, so 5 automations are yours now\. 4 are off until you turn them on\.$/);
  assert.deepEqual(lines(task), [
    "Off, because these would work with your access:",
    "- Daily list",
    "- From the form",
    "- From the shop",
    "- Shared read",
    "Still on, because these only use their own access:",
    "- Shared add",
  ]);
  const may: Record<string, number> = {};
  const does = async (cap: string, input: object): Promise<void> => {
    may[cap + ("enabled" in input ? ` ${String(input.enabled)}` : "")] = (await api(d, to.token, cap, { idempotencyKey: `may-${cap}-${JSON.stringify(input)}`, ...input })).status;
  };
  const seen = await api(d, to.token, "automations.get", { automationId: m.daily });
  assert.equal(seen.status, 200, JSON.stringify(seen.data));
  assert.match(String(seen.data.automation.pausedReason), /left|removed/i, "it says why it is off");
  assert.notEqual((await api(d, to.token, "runs.get", { runId: m.oldRun })).status, 200, "what it did for Dana stays Dana's");
  await does("automations.update", { automationId: m.daily, name: "Daily list, now mine" });
  await does("automations.set_enabled", { automationId: m.daily, enabled: true });
  assert.deepEqual(row(w, m.daily).slice(0, 2), [to.personId, "on"]);
  await does("automations.run", { automationId: m.daily });
  await does("automations.set_enabled", { automationId: m.daily, enabled: false });
  await does("automations.delete", { automationId: m.daily });
  assert.deepEqual([...new Set(Object.values(may))], [200], JSON.stringify(may));
  await on(d, to.token, m.hook);
  assert.equal(await post(d, m.url, "after-on"), true, "the same web address works again after On");
  await on(d, to.token, m.reads);
  assert.equal(row(w, m.reads)[2], to.personId, "it reads as the person who turned it on");
  const [left] = await told(d, to.token);
  assert.deepEqual(lines(left).slice(0, 2), ["Off, because these would work with your access:", "- From the form"], "only what still waits is listed");
  assert.ok(left?.state === "todo", "it stays open until the last one");
  await on(d, to.token, m.form);
  assert.deepEqual((await told(d, to.token)).filter((t) => t.state !== "done"), [], "the last On finishes the task");
}
const owner = (d: Daemon, w: World) => ({ personId: String(w.rows("SELECT owner_id FROM automations_defs WHERE name = 'Owner probe'")[0]!["owner_id"]), token: d.token });
const probe = (d: Daemon) => make(d, d.token, "Owner probe", { key: "manual" }, FIND);

live("removing somebody hands their automations on, off until the new owner turns them on", async (d, w) => {
  await probe(d);
  const m = await danas(d, w);
  await ok(d, d.token, "members.remove", { personId: w.dana.personId, plan: [] });
  await handedOver(d, w, m, owner(d, w));
});

live("somebody who leaves by themselves leaves their automations to the Space's owner, the same way", async (d, w) => {
  await probe(d);
  const m = await danas(d, w);
  await ok(d, w.dana.token, "spaces.leave", { confirm: true });
  await handedOver(d, w, m, owner(d, w));
});

live("a fault in the middle of a removal leaves nothing lost: the second try finishes it", async (d, w) => {
  await probe(d);
  const m = await danas(d, w);
  breaks(d, `"owner_id" ON automations_defs`);
  const first = await api(d, d.token, "members.remove", { personId: w.dana.personId, plan: [], idempotencyKey: "auto-1" });
  assert.notEqual(first.status, 200, "the failure is said, not swallowed");
  assert.equal((await w.state()).answersDana, false, "they are out all the same");
  repaired(d);
  await ok(d, d.token, "members.remove", { personId: w.dana.personId, plan: [] });
  await handedOver(d, w, m, owner(d, w));
});

test("a company that upgrades: automations of somebody who left before this version go off once and are handed on the same way", { timeout: 240_000 }, async (t) => {
  const dir = seededDir();
  const start = () => boot(dir, undefined, undefined, clock);
  let d = await start();
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let w = await world(d);
  await probe(d);
  const m = await danas(d, w);
  const to = owner(d, w);
  // as earlier versions left it. Dana is out and nothing was handed on
  const before = w.rows("SELECT id, status, runs_as FROM automations_defs WHERE owner_id = ?", w.dana.personId);
  for (const { id } of before) d.db!.run("UPDATE automations_defs SET owner_id = ? WHERE id = ?", to.personId, id);
  await ok(d, w.dana.token, "spaces.leave", { confirm: true });
  for (const r of before) d.db!.run("UPDATE automations_defs SET owner_id = ? WHERE id = ?", w.dana.personId, r["id"]);
  await d.hooks?.pump?.();
  // three got the new owner in their own row and nowhere else, and one of them was filed under the Space with what it did
  for (const id of [m.daily, m.hook, m.form]) d.db!.run("UPDATE automations_defs SET owner_id = ? WHERE id = ?", to.personId, id);
  for (const [rid, type] of [[m.daily, "automation"], [m.oldRun, "run"]] as const) {
    const wrote = await d.log.appendResult({
      id: `evt_old_${rid}`, type: "resource.created", sv: 1, trace_id: "c0".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: rid,
      payload: { id: rid, type, parent_id: d.space, label: 0, owner_id: w.dana.personId, holds: 0 },
    });
    assert.ok(wrote.ok);
  }
  d.db!.run("DELETE FROM host_passes WHERE key IN ('automations-private', 'automations-left')");
  assert.deepEqual([m.daily, m.hook, m.form, m.shared, m.reads].map((id) => row(w, id)[1]), ["on", "on", "on", "on", "on"], "all still work before the upgrade");
  await d.stop();
  d = await start();
  w = { ...w, rows: (sql, ...a) => d.db!.all(sql, ...a) as ReturnType<World["rows"]> };
  await handedOver(d, w, m, { personId: to.personId, token: d.token });
  // and only once: what the new owner turned on stays on
  await d.stop();
  d = await start();
  assert.deepEqual([m.hook, m.form, m.shared, m.reads].map((id) => row(w, id).slice(0, 2)), Array(4).fill([to.personId, "on"]));
});
