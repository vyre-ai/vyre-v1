// What a step hands on so an act reaches nobody twice: the same mark for every try, one of its own for each round and lane.
import test from "node:test";
import assert from "node:assert/strict";
import { createRunsHost } from "../src/seams/runs.ts";

type In = { call?: { once?: string; prepare?: boolean }; scope?: { once?: string } };
type Said = { name: string; input: In };
async function plan(nodes: unknown[], scope?: Record<string, unknown>, items: unknown[] = [{ id: "rec_1" }]) {
  const said: Said[] = [];
  const host = createRunsHost({
    call: async (name, input) => {
      said.push({ name, input: input as In });
      if (name === "automations.run_plan")
        return { link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1", ...(scope ? { scope } : {}) }, definition: { nodes } };
      if (name === "automations.child_links") return [];
      if (name === "steps-core.run_step" && (input as In).call?.prepare)
        return { prepare: { iterations: items.map((item, n) => ({ iterationKey: String(n), iterationIndex: n, item })) } };
      return { output: {} };
    },
  });
  const r = (await host.resolve({ id: "run_new" }))!;
  const run = async (id: string, call: object) => {
    await r.exec({ id }, { attempt: 1, key: "k", ...call } as never);
    return said;
  };
  return run;
}
const step = { id: "mail", key: "records.create", input: {} };
const marks = (said: Said[]) => said.filter((s) => s.name === "steps-core.run_step").map((s) => s.input.call?.once);
const scopes = (said: Said[]) => said.filter((s) => s.name === "automations.spawn_child").map((s) => s.input.scope?.once);

test("a step of the Run itself hands on the engine's mark", async () => {
  assert.deepEqual(marks(await (await plan([step]))("mail", { once: "run_old:mail" })), ["run_old:mail"]);
});

test("each round of a loop and each lane gets a mark of its own under its step", async () => {
  const loop = { id: "each", key: "loop", input: { concurrency: 1 }, branches: [{ label: "Each", to: "mail" }], next: [] };
  assert.deepEqual(scopes(await (await plan([loop, step]))("each", { once: "run_old:each" })), ["run_old:each:id:rec_1"]);
  const par = { id: "par", key: "parallel", input: { waitFor: "all" }, branches: [{ label: "A", to: "mail" }], next: [] };
  const [lane] = scopes(await (await plan([par, step]))("par", { once: "run_old:par" }));
  assert.match(String(lane), /^run_old:par:.+/);
});

test("a step in a round keeps the round's mark when the whole Run is tried again, and takes its own when it is repeated on purpose", async () => {
  const loop = { id: "each", key: "loop", input: {}, branches: [{ label: "Each", to: "mail" }], next: [] };
  const scope = { containerNodeId: "each", iterationKey: "rec_1", iterationIndex: 0, item: 1, once: "run_old:each:rec_1" };
  assert.deepEqual(marks(await (await plan([loop, step], scope))("mail", { once: "run_new:mail" })), ["run_old:each:rec_1:mail"]);
  assert.deepEqual(marks(await (await plan([loop, step], scope))("mail", { once: "run_new:mail", redone: true })), ["run_new:mail"]);
});

test("a round is known by what it is about, not by its place: when the list changed, nobody takes over the mark of somebody else", async () => {
  const loop = { id: "each", key: "loop", input: { concurrency: 9 }, branches: [{ label: "Each", to: "mail" }], next: [] };
  const of = async (items: unknown[]) => scopes(await (await plan([loop, step], undefined, items))("each", { once: "run_old:each" }));
  const [ada, bea, cy] = [{ name: "Ada" }, { name: "Bea" }, { name: "Cy" }];
  const before = await of([ada, bea, cy]);
  assert.equal(new Set(before).size, 3);
  assert.deepEqual(await of([ada, bea, cy]), before, "the same list again");
  assert.deepEqual(await of([ada, cy]), [before[0], before[2]], "Bea is gone: Cy keeps the mark of Cy");
  assert.deepEqual(await of(["a@x.test", "c@x.test"]), (await of(["a@x.test", "b@x.test", "c@x.test"])).filter((_, n) => n !== 1), "a plain list too");
  assert.deepEqual(await of([{ id: "r1", n: 2 }]), await of([{ id: "r1", n: 1 }]), "a record that was changed since is the same record");
});

test("two entries that look alike each have a mark of their own, and when one is gone nobody can tell which, so the other counts as new", async () => {
  const loop = { id: "each", key: "loop", input: { concurrency: 9 }, branches: [{ label: "Each", to: "mail" }], next: [] };
  const of = async (items: unknown[]) => scopes(await (await plan([loop, step], undefined, items))("each", { once: "run_old:each" }));
  for (const [a, b] of [[{ name: "Pat" }, { name: "Pat" }], [{ id: "r1", to: "a" }, { id: "r1", to: "b" }]]) {
    const two = await of([a, b]);
    assert.equal(new Set(two).size, 2);
    assert.deepEqual(await of([a, b]), two);
    assert.ok(!two.includes((await of([b]))[0]));
  }
});
