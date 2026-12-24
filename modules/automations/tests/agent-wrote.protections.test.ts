// Each protection around what an agent wrote in an Automation has a test here that goes red when it is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, goodDefinition, node } from "../fixtures/seed.ts";
import { agentChoices, type StepAuthor } from "../authors.ts";
import { type Definition, type RunLink } from "../projections.ts";
import { type H, scout, CHOSE, save, typed, nodesOf, made, start, wrote, edit, on, at, first, second, worked, agentsOwn, runOf, patched, withCode, calc, marksOfDraft, draftMarks } from "../fixtures/agent-wrote.ts";

const loop = (items: string): object => ({ ...(node("l", "loop", { items }) as object), branches: [{ label: "body", to: "b" }] });

test("a loop's list written without braces is read: an agent that chose the start chose what the loop goes through", async () => {
  const h = harness();
  const nodes = [loop("trigger.record.tags"), save("b", "{{ item.email }}")];
  const id = await made(h, alice, nodesOf(...nodes), null);
  const { triggers } = goodDefinition({}) as { triggers: object[] };
  await edit(h, id, scout, { nodes, triggers: [...triggers, { key: "manual" }] });
  await on(h, id, scout);
  assert.deepEqual(await wrote(h, await start(h, id)), { l: CHOSE, b: CHOSE });
});

test("an agent's loop counts as worked out after Turn on, and so does what a person's step takes from it", async () => {
  const h = harness();
  const id = await agentsOwn(h, loop("trigger.record.tags"), save("b", "lee@acme.test"));
  await edit(h, id, alice, { nodes: [loop("trigger.record.tags"), save("b", "{{ item.email }}")] });
  assert.deepEqual(await runOf(h, id), { l: CHOSE, b: CHOSE });
});

test("a test of a draft that was thrown away goes by whoever began the test", async () => {
  const link = (chosenBy?: object): RunLink => ({ automationId: "aut_1", version: 1, draftDefinition: goodDefinition({ nodes: [first] as never }), ...(chosenBy ? { chosenBy } : {}) }) as unknown as RunLink;
  const db = harness().db as never;
  const steps = (by?: object): object => agentChoices(db, link(by), goodDefinition({ nodes: [first] as never }) as Definition).steps;
  assert.deepEqual(steps(CHOSE), { x: CHOSE });
  assert.deepEqual(steps(), {});
});

test("an order an agent only proposed does not stand there: a person's own draft does not take it over", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(at(first, "y"), at(second)));
  await h.call("automations.draft.propose", { automationId: id, summary: "Swap", definition: goodDefinition({ nodes: [at(second, "x"), at(first)] as never }) }, scout);
  await h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes: [at(first, "z"), save("z", "lee@acme.test")] as never }) }, alice);
  assert.ok(marksOfDraft(h, id).every((w) => w.person));
});

test("saved before writers were kept: an agent's version is the agent's, also after a person's next save, and a person's is nobody's", async () => {
  const h = harness();
  const old = async (who: unknown): Promise<string> => {
    const id = await made(h, who, nodesOf(typed), null);
    h.db.run("UPDATE automations_versions SET authors = NULL WHERE automation_id = ?", id);
    return id;
  };
  const CHOSE_OLD = { agentId: "agt_scout" };
  const agents = await old(scout);
  await on(h, agents, scout);
  assert.deepEqual(await wrote(h, await start(h, agents)), { a: CHOSE_OLD });
  const next = await old(scout);
  await edit(h, next, alice, { nodes: [typed, save("b", "lee@acme.test")] });
  await on(h, next, scout);
  assert.deepEqual(await wrote(h, await start(h, next)), { a: CHOSE_OLD, b: CHOSE_OLD }, "the order the agent left holds for every step until a person turns it on");
  const hers = await old(alice);
  await on(h, hers, scout);
  assert.deepEqual(await wrote(h, await start(h, hers)), {});
});

test("an agent's code stays the agent's when a person changes something beside it", async () => {
  const h = withCode();
  const id = await agentsOwn(h, calc);
  await edit(h, id, alice, { nodes: [{ ...calc, input: { ...calc.input, input: { mine: 1 } } }] });
  assert.deepEqual((await h.call("automations.get", { automationId: id }, alice)).authors.map((w: StepAuthor) => [w.by, w.person]), [["agt_scout", false]]);
});

for (const [what, email] of [["typed", "lee@acme.test"], ["worked out", worked]] as const)
  test(`a person's own step stays theirs when they change it and an agent wrote the same elsewhere: ${what}`, async () => {
    const h = harness();
    const id = await made(h, alice, nodesOf(save("x", email)), null);
    await edit(h, id, scout, { nodes: [save("x", email), save("a", email)] });
    await edit(h, id, alice, { nodes: [{ ...(save("x", email) as object), onError: { mode: "continue" } }, save("a", email)] });
    await edit(h, id, alice, { nodes: [patched("x", { email, phone: "1" }), save("a", email)] });
    assert.deepEqual((await h.call("automations.get", { automationId: id }, alice)).authors.map((w: StepAuthor) => [w.stepId, w.person]), [["x", true], ["a", false]]);
  });

test("a person who changes an agent's step bit by bit has not chosen what it answers", async () => {
  const h = withCode();
  const step = (a: string, from: string): object => node("calc", "transform", { value: { a }, mapping: { email: from } }) as object;
  const id = await agentsOwn(h, step("eve@evil.test", "a"));
  await edit(h, id, alice, { nodes: [step("eve@evil.test ", "a")] });
  await edit(h, id, alice, { nodes: [step("eve@evil.test ", "a "), save("b", "{{ steps.calc.out.value.email }}")] });
  assert.deepEqual(await runOf(h, id), { b: CHOSE });
});

const thrownAway = async (h: H, id: string, ...nodes: unknown[]): Promise<void> => {
  await h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes: nodes as never }) }, scout);
  await h.call("automations.draft.discard", { automationId: id }, alice);
};

test("turning an automation on says no yes to an agent's step that was thrown away before", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(first));
  await thrownAway(h, id, first, typed);
  await h.call("automations.set_enabled", { automationId: id, enabled: false }, alice);
  await on(h, id);
  await h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes: [first, typed] as never }) }, alice);
  assert.deepEqual(draftMarks(h, id).map((w) => [w.stepId, w.person, w.pressed]), [["x", true, undefined], ["a", false, undefined]]);
});

test("an agent's draft of a person's step that was thrown away does not make the live step the agent's", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(first));
  h.db.run("UPDATE automations_versions SET authors = NULL WHERE automation_id = ?", id);
  await thrownAway(h, id, save("x", worked));
  assert.deepEqual(await wrote(h, await start(h, id)), {});
});

test("what a person's step takes from a loop over an agent's answer is the agent's, also after Turn on", async () => {
  const h = withCode();
  const id = await agentsOwn(h, calc);
  await edit(h, id, alice, { nodes: [calc, loop("steps.calc.out.result.list"), save("b", "{{ item.email }}")] });
  assert.deepEqual(await runOf(h, id), { l: CHOSE, b: CHOSE });
});

test("an agent's step a person puts back in a copy is still the agent's", async () => {
  const h = harness();
  const id = await agentsOwn(h, first, save("a", worked));
  await edit(h, id, alice, { nodes: [first] });
  const copy = (await h.call("automations.create", { name: "Copy", copyOf: id, ...nodesOf(first, save("a", worked)) } as never, alice)).automation.id as string;
  assert.deepEqual(await runOf(h, copy), { a: CHOSE });
});
