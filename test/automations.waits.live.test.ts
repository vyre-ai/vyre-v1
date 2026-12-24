// A step that waits for something to happen goes on when it happens, not only when its time runs out.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { bootHour } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, o: Any;
const key = (): Any => ({ idempotencyKey: `waits-${++k}` });
const until = async (runId: string, want: string[], tries = 100): Promise<string> => {
  let status = "";
  for (let i = 0; i < tries; i++) {
    await h.d.hooks!.pump();
    status = (await o.call("runs.get", { runId })).run.status;
    if (want.includes(status)) return status;
    await new Promise((s) => setTimeout(s, 100));
  }
  return status;
};

before(async () => {
  h = await bootHour("automation-waits");
  o = h.owner;
}, { timeout: 300_000 });
after(async () => {
  await h.stop();
  fs.rmSync(h.dir, { recursive: true, force: true });
});

test("a run waiting for a new record goes on when the record is made", { timeout: 100_000 }, async () => {
  const made = await o.call("automations.create", {
    name: "Waits for a company",
    definition: {
      triggers: [{ key: "manual" }],
      nodes: [{ id: "n1", key: "wait", input: { event: { event: "record.created" }, timeout: "1d" } }],
    },
    ...key(),
  });
  const id = made.automation?.id ?? made.id;
  const run = await o.call("automations.run", { automationId: id, ...key() });
  assert.equal(await until(run.runId, ["waiting"]), "waiting");
  await o.call("records.create", { type: "company", fields: { name: "Arrives" }, ...key() });
  assert.equal(await until(run.runId, ["succeeded", "failed"]), "succeeded");
});

test("a run waiting for one record stays waiting when another one arrives", { timeout: 100_000 }, async () => {
  const made = await o.call("automations.create", {
    name: "Waits for one name",
    definition: {
      triggers: [{ key: "manual" }],
      nodes: [{ id: "n1", key: "wait", input: { event: { event: "record.created", filter: { type: "contact" } }, timeout: "1d" } }],
    },
    ...key(),
  });
  const id = made.automation?.id ?? made.id;
  const run = await o.call("automations.run", { automationId: id, ...key() });
  assert.equal(await until(run.runId, ["waiting"]), "waiting");
  await o.call("records.create", { type: "company", fields: { name: "Not it" }, ...key() });
  assert.equal(await until(run.runId, ["succeeded", "failed"], 80), "waiting", "a company is not a contact");
  await o.call("records.create", { type: "contact", fields: { name: "It" }, ...key() });
  assert.equal(await until(run.runId, ["succeeded", "failed"]), "succeeded");
});
