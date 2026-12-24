// An agent that writes a step may put in what it read. The step remembers that until a person presses Turn on, and nobody is shown it.
import test from "node:test";
import assert from "node:assert/strict";
import { forgetRead } from "../../../host/src/seams/answer-kept.ts";
import { clearReads, noteRead } from "../../../host/src/seams/answer-reads.ts";
import { harness } from "../fixtures/db.ts";
import { admin, alice, goodDefinition } from "../fixtures/seed.ts";
import {
  byEmail,
  calc,
  CHOSE,
  edit,
  type H,
  made,
  nodesOf,
  on,
  patched,
  save,
  scout,
  start,
  typed,
  withCode,
  worked,
  wrote,
} from "../fixtures/agent-wrote.ts";

const resource = { type: "task", id: "tsk_closed" };
const closed = { ...resource, person: alice.id };

test("a step an agent typed in carries what it had read, until a person turns the Automation on", async (t) => {
  noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource });
  t.after(() => forgets());
  const h = harness();
  const id = await made(h, scout, nodesOf(typed));
  assert.deepEqual(await wrote(h, await start(h, id)), { a: { ...CHOSE, reads: [closed] } });
  assert.ok(
    !JSON.stringify(await h.call("automations.get", { automationId: id }, alice)).includes("tsk_closed"),
    "no reader is told what it read",
  );
  await on(h, id);
  assert.ok(
    !JSON.stringify(await wrote(h, await start(h, id))).includes("tsk_closed"),
    "a person read the step and said yes",
  );
});

/** Two agents: the first read nothing, the second read the closed task. Each writes one step. */
const other = { ...(scout as object), id: "agt_other", thread: "thr_2" } as never;
const reading = (t: { after: (f: () => void) => void }, agent = "agt_scout", thread = "thr_1"): void => {
  noteRead({ thread, agent, asker: alice.id, resource });
  t.after(() => forgets(thread, agent));
};
const readOf = async (h: H, id: string): Promise<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries((await wrote(h, await start(h, id))) as Record<string, { reads?: unknown }>).map(([k, v]) => [
      k,
      v.reads,
    ]),
  );

test("Turn on does not cover what a formula puts together: nobody could read it", async (t) => {
  reading(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(save("a", worked), save("b", "{{ trigger.record.email }}")));
  await on(h, id);
  assert.deepEqual(await readOf(h, id), { a: [closed], b: undefined }, "a plain name can be read, a formula can not");
});

test("Turn on does not cover what an agent code step answers, also where a step of a person posts it", async (t) => {
  reading(t);
  const h = withCode();
  const id = await made(h, scout, nodesOf(calc));
  await edit(h, id, alice, { nodes: [calc, byEmail] });
  await on(h, id);
  assert.deepEqual((await readOf(h, id))["b"], [closed]);
});

test("a step that takes from the steps of two agents carries what both had read", async (t) => {
  reading(t, "agt_other", "thr_2");
  const h = withCode();
  const quiet = { ...calc, id: "quiet" };
  const id = await made(h, scout, nodesOf(quiet), null);
  await edit(h, id, other, { nodes: [quiet, calc] });
  await edit(h, id, alice, {
    nodes: [quiet, calc, save("b", "{{ steps.quiet.out.result.email }} {{ steps.calc.out.result.email }}")],
  });
  await on(h, id);
  assert.deepEqual((await readOf(h, id))["b"], [closed]);
});

/** The answer ends and the chat holds nothing any more: from then on only the Automation itself can still know what was read. */
function forgets(thread = "thr_1", agent = "agt_scout"): void {
  clearReads(thread, agent, alice.id);
  forgetRead(thread, agent, resource);
}

test("an agent that changes its step in a later answer, where it read nothing, does not clear what the step carries", async (t) => {
  reading(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(save("a", worked)));
  forgets();
  await edit(h, id, scout, { nodes: [{ ...save("a", worked), title: "Save", settings: { retry: 1 } } as never] });
  assert.deepEqual((await readOf(h, id))["a"], [closed], "a setting changed");
  await edit(h, id, scout, { nodes: [save("fresh", worked)] });
  assert.deepEqual((await readOf(h, id))["fresh"], [closed], "the words stand in a new step");
  await on(h, id);
  assert.deepEqual((await readOf(h, id))["fresh"], [closed], "Turn on does not cover a formula");
});

test("words an agent took out and puts back later still carry what it had read", async (t) => {
  reading(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(save("a", "secret@acme.test")));
  forgets();
  await edit(h, id, scout, { nodes: [save("b", "nothing@acme.test")] });
  await on(h, id);
  await edit(h, id, scout, { nodes: [save("c", "secret@acme.test")] });
  assert.deepEqual((await readOf(h, id))["c"], [closed]);
  await on(h, id);
  assert.equal((await readOf(h, id))["c"], undefined, "a person read it and said yes");
});

test("a draft that was thrown away is not forgotten: the agent writes its words again in a later answer", async (t) => {
  const h = harness();
  const id = await made(h, alice, nodesOf(save("x", "one@acme.test")));
  reading(t);
  await edit(h, id, scout, { nodes: [save("a", worked)] });
  forgets();
  await h.call("automations.draft.discard", { automationId: id }, alice);
  await edit(h, id, scout, { nodes: [save("b", worked)] });
  await on(h, id);
  assert.deepEqual((await readOf(h, id))["b"], [closed]);
});

test("an agent that changes an Automation that is on, in a new chat, still carries what it had read before", async (t) => {
  reading(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(typed), alice);
  forgets();
  assert.equal((await readOf(h, id))["a"], undefined, "a person read these words and said yes");
  await edit(h, id, { ...(scout as object), thread: "thr_9" } as never, { nodes: [save("a", "two@acme.test")] });
  assert.deepEqual((await readOf(h, id))["a"], [closed], "nobody has read the new words yet");
  await on(h, id);
  assert.equal((await readOf(h, id))["a"], undefined);
});

/** The Automation becomes the company's, so another person can turn it on. */
const shared = (h: H, id: string): Promise<unknown> => h.call("automations.promote", { automationId: id, confirm: true }, alice);

test("only the person the agent read for can let the words out: another person who turns it on did not read those things", async (t) => {
  reading(t);
  const h = harness({ authorize: () => true });
  const id = await made(h, scout, nodesOf(typed), null);
  await shared(h, id);
  await on(h, id, admin);
  assert.deepEqual((await readOf(h, id))["a"], [closed], "somebody else pressed");
  await on(h, id);
  assert.equal((await readOf(h, id))["a"], undefined, "the person it read for pressed");
});

test("another person who changes some of the agent's step does not let out the words that still stand in it", async (t) => {
  reading(t);
  const h = harness({ authorize: () => true });
  const step = (role: string): object => patched("a", { email: "secret@acme.test", role });
  const id = await made(h, scout, nodesOf(step("x")), null);
  await shared(h, id);
  await edit(h, id, admin, { nodes: [step("y")] });
  await on(h, id, admin);
  assert.deepEqual((await readOf(h, id))["a"], [closed]);
  await on(h, id);
  assert.equal((await readOf(h, id))["a"], undefined, "the person it read for pressed");
});

test("a person took out all the agent had made, and the agent writes it again later", async (t) => {
  reading(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(typed));
  await on(h, id);
  forgets();
  await edit(h, id, alice, goodDefinition({ triggers: [{ key: "manual" }], nodes: [save("x", "one@acme.test")] as never }));
  await edit(h, id, alice, goodDefinition({ triggers: [{ key: "manual" }], nodes: [save("y", "two@acme.test")] as never }));
  await edit(h, id, scout, { nodes: [save("z", "eve@evil.test")] });
  assert.deepEqual((await readOf(h, id))["z"], [closed]);
});
