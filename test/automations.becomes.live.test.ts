// On a running Space: an automation "when status is won and email is this" starts when both become true, once, and a save that changes neither does not start it again.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { bootHour, twoMembers } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, o: Any;
const key = (): Any => ({ idempotencyKey: `becomes-${++k}` });
const nodes = [{ id: "n1", key: "records.find", input: { type: "contact" } }];
const make = async (name: string, filter: Any): Promise<string> => {
  const made = await o.call("automations.create", { name, definition: { triggers: [{ key: "record_change", filter }], nodes }, ...key() });
  const id = made.automation?.id ?? made.id;
  await o.call("automations.set_enabled", { automationId: id, enabled: true, ...key() });
  return id;
};
const starts = async (id: string): Promise<number> => {
  for (let i = 0; i < 15; i++) {
    await h.d.hooks!.pump();
    await new Promise((s) => setTimeout(s, 100));
  }
  return (await o.call("runs.list", { scope: "subject", subject: { type: "automation", id } })).runs?.length ?? 0;
};

before(async () => {
  h = await bootHour("automation-becomes", { keepDir: true });
  o = h.owner;
  await twoMembers(h);
}, { timeout: 300_000 });
after(async () => { await h.stop(); fs.rmSync(h.dir, { recursive: true, force: true }); });

test("it starts when the sentence becomes true, once", { timeout: 100_000 }, async () => {
  const both = await make("Won and known", { type: "contact", where: { name: "Acme", email: "lena@acme.test" } });
  const onName = await make("Name changed", { type: "contact", op: "updated", fields: ["name"] });
  const made = await o.call("records.create", { type: "contact", fields: { name: "Other", email: "lena@acme.test" }, ...key() });
  const rec = made.record;
  const save = (fields: Any): Promise<Any> => o.call("records.update", { type: "contact", recordId: rec.id, patch: fields, ...key() });
  assert.equal(await starts(both), 0, "only one of the two is true");
  await save({ name: "Acme", email: "lena@acme.test" });
  assert.equal(await starts(both), 1, "both are true now");
  assert.equal(await starts(onName), 1, "the name changed");
  // a form sends every field; saving identical values writes nothing at all, so something else has to differ
  await save({ name: "Acme", email: "lena@acme.test", phone: "+66 1 234 5678" });
  assert.equal(await starts(both), 1, "both were already true");
  assert.equal(await starts(onName), 1, "the name did not change");
});

test("a save that writes only one of the two fields starts it when both are then true", { timeout: 100_000 }, async () => {
  const id = await make("Two saves", { type: "contact", where: { name: "Beta", email: "kim@beta.test" } });
  const made = await o.call("records.create", { type: "contact", fields: { name: "Other", email: "kim@beta.test" }, ...key() });
  const save = (fields: Any): Promise<Any> => o.call("records.update", { type: "contact", recordId: made.record.id, patch: fields, ...key() });
  await save({ name: "Beta" });
  assert.equal(await starts(id), 1, "only the name was written, the email already fit");
  await save({ phone: "+66 2 000 0000" });
  assert.equal(await starts(id), 1, "both were already true");
  // two saves before anything is read: each is judged as the record was at that save
  await save({ name: "Other" });
  await save({ name: "Beta" });
  await save({ name: "Other" });
  assert.equal(await starts(id), 2, "it became true once more in between");
});

test("the other field changing a moment later does not change what a save is judged on", { timeout: 100_000 }, async () => {
  const id = await make("Close saves", { type: "contact", where: { name: "Gamma", email: "lena@gamma.test" } });
  const record = async (email: string): Promise<Any> => (await o.call("records.create", { type: "contact", fields: { name: "Other", email }, ...key() })).record;
  const save = (rec: Any, fields: Any): Promise<Any> => o.call("records.update", { type: "contact", recordId: rec.id, patch: fields, ...key() });

  const missed = await record("lena@gamma.test");
  await save(missed, { name: "Gamma" });
  await save(missed, { email: "sam@gamma.test" });
  assert.equal(await starts(id), 1, "it was true at the first save, although not any more");
  const page = (more: Any): Promise<Any> => o.call("automations.why_not", { type: "contact", recordId: missed.id, ...more });
  // newest first, so the second is the save that started it
  const why = await page({ eventId: (await page({})).changes[1].eventId });
  const row = (why.automations ?? []).find((a: Any) => (a.automationId ?? a.id) === id);
  assert.ok(row, JSON.stringify(why));
  assert.deepEqual((row.checks ?? []).filter((c: Any) => !c.ok), [], "the page agrees with what happened");

  const twice = await record("sam@gamma.test");
  await save(twice, { name: "Gamma" });
  await save(twice, { email: "lena@gamma.test" });
  assert.equal(await starts(id), 2, "it became true at the second save only");
});
