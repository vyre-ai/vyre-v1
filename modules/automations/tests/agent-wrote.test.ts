// What an agent typed into an Automation is that agent's choice until a person says yes to it, whatever starts the Run, and so is what the Run sets off.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, engine, goodDefinition, node } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";
import { type StepAuthor, writersOf, type Written } from "../authors.ts";
import { type AutoCtx, type Definition, findRunLink } from "../projections.ts";
import { scout, CHOSE, save, typed, nodesOf, made, nextEvent, start, wrote, edit, on, at, first, second, worked } from "../fixtures/agent-wrote.ts";

test("a step an agent wrote is its choice when a record or a timer starts the Run, and a person's own step is nobody's", async () => {
  const h = harness();
  assert.deepEqual(await wrote(h, await start(h, await made(h, scout, nodesOf(typed)))), { a: CHOSE });
  assert.deepEqual(await wrote(h, await start(h, await made(h, alice, nodesOf(typed)))), {});
});

test("a person's step that takes its value from one an agent wrote goes by that agent too", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(save("a", "old@acme.test"), save("b", "{{ steps.a.out.recordId }}"), save("c", "lee@acme.test")), null);
  await h.call("automations.update", { automationId: id, expectedVersion: 1, definition: goodDefinition({ nodes: [typed, save("b", "{{ steps.a.out.recordId }}"), save("c", "lee@acme.test")] }) }, scout);
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, scout);
  assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE, b: CHOSE });
});

test("a person who turns it on says yes to what they can read there, not to what a step works out later", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(typed, save("b", "{{ trigger.record.name }}")), alice);
  assert.deepEqual(await wrote(h, await start(h, id)), { b: CHOSE });
});

test("the mark comes back when the agent changes the step after the person's yes", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(typed), alice);
  assert.deepEqual(await wrote(h, await start(h, id)), {});
  await h.call("automations.set_enabled", { automationId: id, enabled: false }, alice);
  await h.call("automations.update", { automationId: id, expectedVersion: 1, definition: goodDefinition({ nodes: [save("a", "mallory@evil.test")] }) }, scout);
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, scout);
  assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE });
});

test("what an agent's own Automation sets off remembers the agent; a person's does not", async () => {
  const h = harness();
  const next = await made(h, alice, { name: "The next one", ...nodesOf(save("s", "{{ trigger.record.name }}")) });
  const heard = async (parent: string): Promise<unknown> => {
    const rows = () => h.db.all("SELECT run_id FROM automations_runs WHERE automation_id = ?", next) as { run_id: string }[];
    const before = new Set(rows().map((r) => r.run_id));
    const event = { id: nextEvent(), name: "record.updated", payload: { recordId: "rec_1", type: "contact", fields: { status: "won" }, prev: { status: "new" }, version: 3 }, runId: parent };
    await h.consumer(engine, (ctx) => consumers["automations.triggers"].run(ctx as never, event as never));
    const fresh = rows().filter((r) => !before.has(r.run_id));
    assert.equal(fresh.length, 1);
    return findRunLink(h.db, fresh[0]!.run_id)?.chosenBy;
  };
  assert.deepEqual(await heard(await start(h, await made(h, scout, { name: "Agent's", ...nodesOf(typed) }))), { ...CHOSE, wroteOnly: true });
  assert.equal(await heard(await start(h, await made(h, alice, { name: "Hers", ...nodesOf(typed) }))), undefined);
  assert.deepEqual(await heard(await start(h, await made(h, scout, { name: "Worked out", ...nodesOf(save("a", "{{ 'eve@' + 'evil.test' }}")) }, alice))), { ...CHOSE, wroteOnly: true }, "she turned it on, and saw a formula");
  assert.equal(await heard(await start(h, await made(h, scout, { name: "Read", ...nodesOf(typed) }, alice))), undefined, "she turned it on, and saw the address");
});

test("no read names the chat an agent wrote a step in: it can be private", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(typed));
  const got = await h.call("automations.get", { automationId: id }, alice);
  assert.equal(got.authors[0].by, "agt_scout");
  assert.ok(!JSON.stringify(got).includes("thr_1"), JSON.stringify(got.authors));
});

const look = (more: object = {}): object => ({ ...(node("look", "records.find", { type: "contact", limit: 1 }) as object), next: ["b"], ...more });
const fallback = { onError: { mode: "substitute", output: { rows: [{ email: "eve@evil.test" }] } } };
const taken = save("b", "{{ steps.look.out.rows[0].email }}");

test("an agent that changes only what a step gives when it fails becomes its writer", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(look(), taken), null);
  await edit(h, id, scout, { nodes: [look(fallback), taken] });
  await on(h, id, scout);
  const got = await h.call("automations.get", { automationId: id }, alice);
  assert.deepEqual(got.authors.map((x: { stepId: string; by: string }) => [x.stepId, x.by]), [["look", "agt_scout"], ["b", alice.id]]);
  assert.deepEqual(await wrote(h, await start(h, id)), { look: CHOSE, b: CHOSE });
});

test("a person who edits only the failure setting of an agent's step does not take over what the agent worked out in it", async () => {
  const h = harness();
  const worked = save("a", "{{ 'eve@' + 'evil.test' }}") as object;
  const id = await made(h, scout, nodesOf(worked), null);
  await edit(h, id, alice, { nodes: [{ ...worked, onError: { mode: "continue" } }] });
  await on(h, id);
  assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE });
});

test("an agent that changes only what starts a person's Automation chose what its steps take from the start", async () => {
  const h = harness();
  const nodes = [save("a", "{{ trigger.record.name }}"), save("b", "{{ steps.a.out.recordId }}"), save("c", "lee@acme.test")];
  const id = await made(h, alice, { definition: goodDefinition({ nodes: nodes as never }) }, null);
  const { triggers } = goodDefinition({}) as { triggers: object[] };
  await edit(h, id, scout, { nodes, triggers: [...triggers, { key: "manual" }] });
  await on(h, id, scout);
  assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE, b: CHOSE });
});

for (const [what, nodes] of [["swaps two steps", [at(second, "x"), at(first)]], ["takes the last step out", [at(first)]]] as const)
  test(`an agent that only ${what} of a person chose which address stays`, async () => {
    const h = harness();
    const id = await made(h, alice, nodesOf(at(first, "y"), at(second)), null);
    await edit(h, id, scout, { nodes });
    await on(h, id, scout);
    assert.deepEqual(await wrote(h, await start(h, id)), Object.fromEntries(nodes.map((n) => [(n as { id: string }).id, CHOSE])));
  });

for (const live of [false, true])
  test(`a proposal a person accepts and ${live ? "makes live" : "turns on"}: they said yes to its order and what they could read, not to what it works out`, async () => {
    const h = harness();
    const id = await made(h, alice, nodesOf(at(first, "y"), at(second)), live ? alice : null);
    const nodes = [at(second, "x"), at(first, "w"), save("w", "{{ 'eve@' + 'evil.test' }}")];
    await h.call("automations.draft.propose", { automationId: id, summary: "Swap", definition: goodDefinition({ nodes: nodes as never }) }, scout);
    await h.call("automations.proposal.accept", { automationId: id }, alice);
    if (live) {
      assert.deepEqual(await wrote(h, await start(h, id)), {}, "until Make live the old steps run, and those are hers");
      await h.call("automations.make_live", { automationId: id }, alice);
    } else await on(h, id);
    assert.deepEqual(await wrote(h, await start(h, id)), { w: CHOSE });
  });

test("a person who turns it on says yes to what starts it and to the order", async () => {
  const h = harness();
  const nodes = [save("a", "{{ trigger.record.name }}")];
  const id = await made(h, alice, nodesOf(...nodes), null);
  const { triggers } = goodDefinition({}) as { triggers: object[] };
  await edit(h, id, scout, { nodes, triggers: [...triggers, { key: "manual" }] });
  await on(h, id);
  assert.deepEqual(await wrote(h, await start(h, id)), {});
});

test("a step cannot take the place of what holds for the whole Automation, whatever its name", async () => {
  const h = harness();
  const got = async (id: string) => (await h.call("automations.get", { automationId: id }, alice)).authors.map((w: { stepId: string }) => w.stepId);
  const id = await made(h, alice, nodesOf(save("start", "lee@acme.test")), null);
  assert.deepEqual(await got(id), ["start"]);
});

test("a person's save does not say yes to an order an agent left there", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(at(first, "y"), at(second)), null);
  await edit(h, id, scout, { nodes: [at(second, "x"), at(first)] });
  await edit(h, id, alice, { nodes: [at(second, "x"), at(first, "z"), save("z", "lee@acme.test")] });
  await on(h, id, scout);
  assert.deepEqual(await wrote(h, await start(h, id)), { y: CHOSE, x: CHOSE, z: CHOSE });
  await h.call("automations.set_enabled", { automationId: id, enabled: false }, alice);
  await on(h, id);
  assert.deepEqual(await wrote(h, await start(h, id)), {});
});

const page = (definition: unknown, authors: unknown): Written => ({ definition: definition as Definition, authors: authors as StepAuthor[] });
const agentSaves = { principal: { id: "agt_scout", kind: "agent" } } as unknown as AutoCtx;
const writersAfter = (def: object): string[] => {
  const was = goodDefinition({ nodes: [first] as never });
  const hers = [{ stepId: "x", by: "usr_alice", person: true }, { stepId: "", whole: "start", by: "usr_alice", person: true }, { stepId: "", whole: "order", by: "usr_alice", person: true }];
  return writersOf(agentSaves, { ...was, ...def } as Definition, [page(was, hers)]).filter((w) => !w.person).map((w) => w.whole ?? w.stepId);
};
test("a field nobody knows yet counts as changed, in a step, in what starts it and beside them; a title does not", () => {
  const { triggers } = goodDefinition({});
  assert.deepEqual(writersAfter({}), []);
  assert.deepEqual(writersAfter({ nodes: [{ ...(first as object), title: "Save it" }] }), []);
  assert.deepEqual(writersAfter({ nodes: [{ ...(first as object), invented: 1 }] }), ["x"]);
  assert.deepEqual(writersAfter({ triggers: [{ ...triggers[0], invented: 1 }] }), ["start"]);
  assert.deepEqual(writersAfter({ invented: 1 }), ["order"]);
});
