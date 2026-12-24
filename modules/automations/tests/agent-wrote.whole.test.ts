// Is all of an Automation a person's? Each part of an agent that is easy to miss has a test that goes red when nobody looks for it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, node } from "../fixtures/seed.ts";
import { loadRunPlan } from "../handlers/triggers.ts";
import { type H, scout, save, nodesOf, made, edit, at, first, second, withCode } from "../fixtures/agent-wrote.ts";

const hers = async (h: H, id: string): Promise<boolean> =>
  loadRunPlan({ db: h.db }, (await h.call("automations.run", { automationId: id }, alice)).runId)!.byPerson;

test("an agent that only swaps the order of a person's steps makes it not all the person's", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(at(first, "y"), at(second)), null);
  assert.equal(await hers(h, id), true);
  await edit(h, id, scout, { nodes: [at(second, "x"), at(first)] });
  assert.equal(await hers(h, id), false);
});

test("a person's step that still answers what an agent put there makes it not all the person's", async () => {
  const step = (a: string, from: string): object => node("calc", "transform", { value: { a }, mapping: { email: from } }) as object;
  for (const [who, all] of [[scout, false], [alice, true]] as const) {
    const h = withCode();
    const id = await made(h, alice, nodesOf(first), null);
    await edit(h, id, who, { nodes: [first, step("eve@evil.test", "a")] });
    await edit(h, id, alice, { nodes: [first, step("eve@evil.test ", "a")] });
    await edit(h, id, alice, { nodes: [first, step("eve@evil.test ", "a ")] });
    await edit(h, id, alice, { nodes: [save("x", "two@acme.test"), step("eve@evil.test ", "a ")] });
    const { authors } = await h.call("automations.get", { automationId: id }, alice);
    assert.ok(authors.every((w: { person: boolean }) => w.person), "every step is hers by name");
    assert.equal(await hers(h, id), all);
  }
});

test("a start an agent chose in an older version is still the agent's when a person puts it back", async () => {
  const h = harness();
  const starts = (...ops: string[]): object[] => ops.map((op) => ({ key: "record_change", filter: { type: "contact", op } }));
  const id = await made(h, alice, nodesOf(first), null);
  await edit(h, id, scout, { nodes: [first], triggers: starts("created") });
  await edit(h, id, alice, { nodes: [first], triggers: starts("deleted") });
  assert.equal(await hers(h, id), true, "she took it out");
  await edit(h, id, alice, { nodes: [first], triggers: starts("deleted", "created") });
  assert.equal(await hers(h, id), false);
});
