// A Space automation reads only a list its steps name, both then and now, and only while somebody stands behind it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRunsHost } from "../../../host/src/seams/runs.ts";
import { readsOf } from "../handlers/triggers.ts";
import type { Automation, Definition, RunLink } from "../projections.ts";

async function findStep(reads: { person?: string; lists: string[] }, type: string) {
  const calls: unknown[] = [];
  const node = { id: "a", key: "records.find", input: { type } };
  const host = createRunsHost({
    call: (name) => {
      if (name === "automations.run_plan")
        return Promise.resolve({
          link: { principal: { kind: "service", id: "svc_a" }, automationId: "aut_1" },
          definition: { nodes: [node] },
          reads,
        });
      if (name === "steps-core.run_step") {
        calls.push(node);
        return Promise.resolve({ output: {} });
      }
      return Promise.resolve(null);
    },
  });
  const run = await host.resolve({ id: "run_1" });
  assert.ok(run);
  let said = "";
  await run.exec({ id: "a" } as never, { attempt: 1, key: "k" } as never).catch((e: Error) => (said = e.message));
  return { said, read: calls.length };
}

test("a records step reads nothing when nobody has turned the automation on", async () => {
  const got = await findStep({ lists: ["contact"] }, "contact");
  assert.equal(got.read, 0);
  assert.match(got.said, /Nobody has turned this automation on/);
});

test("a records step reads only a list the steps name", async () => {
  const other = await findStep({ person: "usr_a", lists: ["contact"] }, "company");
  assert.equal(other.read, 0);
  assert.match(other.said, /Pick one list/);
  assert.equal((await findStep({ person: "usr_a", lists: ["contact"] }, "contact")).read, 1);
});

test("a list taken out of the automation is not read by an older version that still runs", () => {
  const find = (type: string): Definition => ({ triggers: [], nodes: [{ id: "a", key: "records.find", input: { type } }] });
  const now = { status: "on", runsAs: "usr_a", definition: find("company") } as unknown as Automation;
  const link = { principal: { kind: "person", id: "usr_b" } } as unknown as RunLink;
  assert.deepEqual(readsOf(now, find("contact"), link).lists, []);
  assert.deepEqual(readsOf(now, find("company"), link).lists, ["company"]);
});

test("a repeated run of an automation that is off reads as nobody, whoever pressed first", () => {
  const definition: Definition = { triggers: [], nodes: [{ id: "a", key: "records.find", input: { type: "contact" } }] };
  const off = { status: "off", runsAs: "usr_a", definition } as unknown as Automation;
  const link = { principal: { kind: "service", id: "svc_a" }, payload: { startedBy: "usr_a" } } as unknown as RunLink;
  assert.equal(readsOf(off, definition, link).person, undefined);
});
