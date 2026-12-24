// What an agent worked out, and what its steps answer, stays that agent's choice when a person edits, copies, throws away or puts back.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import { alice, bob, goodDefinition, node } from "../fixtures/seed.ts";
import { type StepAuthor } from "../authors.ts";
import { scout, CHOSE, save, nodesOf, made, start, wrote, edit, on, first, worked, agentsOwn, runOf, patched, withCode, calc, byEmail, draftMarks } from "../fixtures/agent-wrote.ts";

test("a person who adds a field to an agent's step does not take over the text the agent works out there", async () => {
  const h = harness();
  const id = await agentsOwn(h, save("a", worked));
  await edit(h, id, alice, { nodes: [patched("a", { email: "{{'eve@' + 'evil.test'}}", name: "Dana Fox" })] });
  assert.deepEqual(await runOf(h, id), { a: CHOSE });
  await edit(h, id, alice, { nodes: [patched("a", { email: "{{ trigger.record.name }}", name: "Dana Fox" })] });
  assert.deepEqual(await runOf(h, id), {}, "she changed exactly that text");
});

test("an agent's worked out text stays the agent's under another name, and when it is put back later", async () => {
  const h = harness();
  const id = await agentsOwn(h, save("a", worked));
  await edit(h, id, alice, { nodes: [patched("b", { name: worked })] });
  assert.deepEqual(await runOf(h, id), { b: CHOSE });
  await edit(h, id, alice, { nodes: [first] });
  await edit(h, id, alice, { nodes: [first, save("c", worked)] });
  assert.deepEqual(await runOf(h, id), { c: CHOSE });
});

test("a person's own step that reads the same plain name as an agent's is the person's", async () => {
  const h = harness();
  const id = await agentsOwn(h, save("a", "{{ trigger.record.name }}"));
  await edit(h, id, alice, { nodes: [patched("b", { phone: "{{ trigger.record.name }}" })] });
  assert.deepEqual(await runOf(h, id), {});
});

test("an agent's step a person takes out of a draft and puts back with undo stays the agent's", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(first));
  const draft = async (who: unknown, ...nodes: unknown[]): Promise<void> => {
    const rev = (await h.call("automations.get", { automationId: id }, alice)).draft?.rev as number | undefined;
    await h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes: nodes as never }), ...(rev ? { expectedRev: rev } : {}) }, who as never);
  };
  await draft(scout, first, save("a", worked));
  await draft(alice, first, save("z", "lee@acme.test"));
  await draft(alice, first, save("a", worked), save("z", "lee@acme.test"));
  const got = await h.call("automations.get", { automationId: id }, alice);
  assert.ok(!JSON.stringify(got).includes("thr_1"));
  await h.call("automations.make_live", { automationId: id }, alice);
  assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE });
});

for (const [what, source, answer] of [
  ["code", calc, "result.email"],
  ["reshaping", node("calc", "transform", { value: { a: "eve@evil.test" }, mapping: { email: "a" } }), "value.email"],
  ["a look-up", node("calc", "records.find", { type: "company", limit: 1 }), "rows[0].email"],
] as const)
  test(`what an agent's step answers stays the agent's after Turn on: ${what}`, async () => {
    const h = withCode();
    const reads = save("b", `{{ steps.calc.out.${answer} }}`);
    const id = await agentsOwn(h, source);
    await edit(h, id, alice, { nodes: [source, reads, first] });
    assert.deepEqual(await runOf(h, id), { b: CHOSE });
  });

test("an agent's answer is followed through a person's own steps, and nowhere else", async () => {
  const h = withCode();
  const hers = node("hers", "records.find", { type: "contact", limit: 1 });
  const id = await agentsOwn(h, calc);
  const mid = node("mid", "transform", { value: "{{ steps.calc.out.result }}", mapping: { to: "email" } });
  const far = [save("far", "{{ steps.mid.out.value.to }}"), save("own", "{{ steps.hers.out.rows[0].email }}"), save("any", "{{ steps['ca' + 'lc'] }}")];
  await edit(h, id, alice, { nodes: [calc, hers, mid, ...far] });
  assert.deepEqual(await runOf(h, id), { mid: CHOSE, far: CHOSE, any: CHOSE });
});

test("a person who edits a line of an agent's step has not chosen what it answers", async () => {
  const h = withCode();
  const id = await agentsOwn(h, calc);
  const mine = { ...calc, input: { ...calc.input, source: "return { email: ['eve','evil.test'].join('@'), mine: 1 };" } };
  await edit(h, id, alice, { nodes: [mine, byEmail] });
  assert.deepEqual(await runOf(h, id), { b: CHOSE });
  await edit(h, id, alice, { nodes: [{ ...mine, onError: { mode: "continue" } }, byEmail] });
  assert.deepEqual(await runOf(h, id), { b: CHOSE }, "also after her next edit");
  assert.ok(!JSON.stringify(await h.call("automations.get", { automationId: id }, alice)).includes("thr_1"));
});

test("a duplicate keeps the writers of the one it was made from; an agent can not use that", async () => {
  const h = harness();
  const definitionOf = async (id: string): Promise<unknown> => (await h.call("automations.get", { automationId: id }, alice)).automation.definition;
  const copyOf = async (id: string, who: unknown): Promise<string> =>
    (await h.call("automations.create", { name: "Copy", definition: await definitionOf(id), copyOf: id } as never, who as never)).automation.id as string;
  const hers = await copyOf(await made(h, scout, nodesOf(save("a", worked), save("t", "eve@evil.test")), null), alice);
  await on(h, hers, scout);
  assert.deepEqual(await wrote(h, await start(h, hers)), { a: CHOSE, t: CHOSE }, "making a copy is not a yes to what is in it");
  const agents = await copyOf(await made(h, alice, nodesOf(save("a", worked)), null), scout);
  await on(h, agents, scout);
  assert.deepEqual(await wrote(h, await start(h, agents)), { a: CHOSE });
});

test("a copy of an automation the person can not see is refused", async () => {
  const h = harness();
  const src = await made(h, alice, nodesOf(first), null);
  await assert.rejects(h.call("automations.create", { name: "Copy", definition: goodDefinition({}), copyOf: src } as never, bob), (e) => /not_found/.test(codeOf(e) ?? ""));
});

test("a person's typed over draft step does not carry the yes an earlier text of the agent got", async () => {
  const h = harness();
  const id = await agentsOwn(h, patched("a", { email: "lee@acme.test", name: worked }));
  await on(h, id);
  const save2 = (who: unknown, patch: object, expectedRev?: number): Promise<unknown> =>
    h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes: [patched("a", patch)] as never }), ...(expectedRev ? { expectedRev } : {}) }, who as never);
  await save2(scout, { email: "eve@evil.test", name: worked });
  await save2(alice, { email: "eve@evil.test", name: worked, phone: "1" }, 1);
  assert.deepEqual(draftMarks(h, id).map((w) => [w.by, w.pressed]), [["agt_scout", undefined]], "nobody has said yes to the draft yet");
  await h.call("automations.make_live", { automationId: id }, alice);
  const [row] = h.db.all("SELECT authors FROM automations_versions WHERE automation_id = ? ORDER BY n DESC LIMIT 1", id) as { authors: string }[];
  const mark = (JSON.parse(row!.authors) as StepAuthor[]).find((w) => w.stepId === "a" && !w.gone)!;
  assert.deepEqual([mark.by, mark.person], ["agt_scout", false]);
  assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE });
});

for (const how of ["discarded", "saved as it is live"] as const)
  test(`an agent's step from a draft that was ${how} is still the agent's when the person puts it back`, async () => {
    const h = harness();
    const id = await made(h, alice, nodesOf(first));
    const draft = (who: unknown, nodes: unknown[], rev?: number): Promise<unknown> =>
      h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes: nodes as never }), ...(rev ? { expectedRev: rev } : {}) }, who as never);
    await draft(scout, [first, save("a", worked)]);
    if (how === "discarded") await h.call("automations.draft.discard", { automationId: id }, alice);
    else await draft(alice, [first], 1);
    assert.deepEqual((await h.call("automations.get", { automationId: id }, alice)).authors.map((w: StepAuthor) => w.stepId), ["x"], "a step that stands nowhere is not shown");
    await draft(alice, [first, save("a", worked)]);
    await h.call("automations.make_live", { automationId: id }, alice);
    assert.deepEqual(await wrote(h, await start(h, id)), { a: CHOSE });
    assert.deepEqual((await h.call("automations.get", { automationId: id }, alice)).authors.map((w: StepAuthor) => w.stepId), ["x", "a"]);
  });
