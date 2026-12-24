// What an agent had read goes along where its words go: into a copy, into the next answer, into what a Run sets off. And it is let out only by the person it was read for.
import test from "node:test";
import assert from "node:assert/strict";
import { forgetRead } from "../../../host/src/seams/answer-kept.ts";
import { clearReads, noteRead } from "../../../host/src/seams/answer-reads.ts";
import { harness } from "../fixtures/db.ts";
import { admin, alice, bob, engine, node } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";
import { findRunLink } from "../projections.ts";
import { CHOSE, edit, first, type H, made, nextEvent, nodesOf, on, save, scout, second, start, typed, withCode, wrote } from "../fixtures/agent-wrote.ts";

type T = { after: (f: () => void) => void };
type Marks = Record<string, { agentId?: string; threadId?: string; reads?: unknown }>;
const resource = { type: "task", id: "tsk_closed" };
const closed = { ...resource, person: alice.id };
const other = { ...(scout as object), id: "agt_other", thread: "thr_2" } as never;
const newChat = { ...(scout as object), thread: "thr_9" } as never;

/** An agent reads the closed task for somebody. Answers how to make its chat hold nothing any more. */
function reads(t: T, agent = "agt_scout", thread = "thr_1", asker: string = alice.id): () => void {
  const forget = (): void => {
    clearReads(thread, agent, asker);
    forgetRead(thread, agent, resource);
  };
  noteRead({ thread, agent, asker, resource });
  t.after(forget);
  return forget;
}
const marks = async (h: H, id: string): Promise<Marks> => (await wrote(h, await start(h, id))) as Marks;
const share = (h: H, id: string): Promise<unknown> => h.call("automations.promote", { automationId: id, confirm: true }, alice);
const copy = async (h: H, id: string, who: unknown): Promise<string> => {
  const { definition } = (await h.call("automations.get", { automationId: id }, alice)).automation;
  return (await h.call("automations.create", { name: "Copy", definition, copyOf: id } as never, who as never)).automation.id as string;
};

test("an agent's copy is its own, and carries what was read for the first one", async (t) => {
  const forget = reads(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(typed), null);
  forget();
  for (const [who, agentId, threadId] of [[newChat, "agt_scout", "thr_9"], [other, "agt_other", "thr_2"]] as const) {
    const its = await copy(h, id, who);
    await on(h, its, who);
    assert.deepEqual(await marks(h, its), { a: { ...CHOSE, agentId, threadId, reads: [closed] } });
  }
});

test("an agent's copy of a draft carries what was read for the draft", async (t) => {
  const forget = reads(t);
  const h = harness();
  const id = await made(h, alice, nodesOf(first));
  const { definition } = nodesOf(typed);
  await h.call("automations.draft.save", { automationId: id, definition } as never, scout);
  forget();
  const its = (await h.call("automations.create", { name: "Copy", definition, copyOf: id } as never, other)).automation.id as string;
  await on(h, its, other);
  assert.deepEqual((await marks(h, its))["a"]?.reads, [closed]);
});

test("what an agent read in one answer still counts in the next answer of that chat", async (t) => {
  reads(t);
  clearReads("thr_1", "agt_scout", alice.id);
  const h = harness();
  assert.deepEqual((await marks(h, await made(h, scout, nodesOf(typed))))["a"]?.reads, [closed]);
});

test("what an agent read for one person is not let out by another one it works for in the same chat", async (t) => {
  reads(t, "agt_scout", "thr_1", admin.id);
  const h = harness({ authorize: () => true });
  const id = await made(h, scout, nodesOf(typed), null);
  await share(h, id);
  await on(h, id);
  assert.deepEqual((await marks(h, id))["a"]?.reads, [{ ...resource, person: admin.id }], "the agent worked for this person, but read it for somebody else");
  await on(h, id, admin);
  assert.equal((await marks(h, id))["a"]?.reads, undefined, "the person it was read for said yes");
});

test("an agent that adds to a copy still carries what stands behind a step a person made theirs", async (t) => {
  const forget = reads(t);
  const h = withCode();
  const step = (a: string, from: string): object => node("calc", "transform", { value: { a }, mapping: { email: from } }) as object;
  const id = await made(h, alice, nodesOf(step("lee@acme.test", "a")), null);
  await edit(h, id, scout, { nodes: [step("secret@acme.test", "a")] });
  forget();
  await edit(h, id, alice, { nodes: [step("secret@acme.test ", "a")] });
  await edit(h, id, alice, { nodes: [step("secret@acme.test ", "a ")] });
  const hers = await copy(h, id, alice);
  await edit(h, hers, newChat, { nodes: [step("secret@acme.test ", "a "), save("c", "secret@acme.test")] });
  await on(h, hers, scout);
  assert.deepEqual((await marks(h, hers))["c"]?.reads, [closed]);
});

/** What the next Automation remembers when a step of this Run changes a record. */
async function setOff(h: H, runId: string): Promise<{ reads?: unknown } | undefined> {
  const next = await made(h, alice, { name: "The next one", ...nodesOf(save("s", "{{ trigger.record.name }}")) });
  const event = { id: nextEvent(), name: "record.updated", payload: { recordId: "rec_1", type: "contact", fields: { status: "won" }, prev: { status: "new" }, version: 3 }, runId };
  await h.consumer(engine, (ctx) => consumers["automations.triggers"].run(ctx as never, event as never));
  const rows = h.db.all("SELECT run_id FROM automations_runs WHERE automation_id = ?", next) as { run_id: string }[];
  assert.equal(rows.length, 1);
  return findRunLink(h.db, rows[0]!.run_id)?.chosenBy;
}

test("what a Run sets off carries what every agent in it had read, not only the first one", async (t) => {
  const h = harness();
  const id = await made(h, alice, nodesOf(first, second), null);
  await edit(h, id, scout, { nodes: [save("x", "three@acme.test"), second] });
  reads(t, "agt_other", "thr_2");
  await edit(h, id, other, { nodes: [save("x", "three@acme.test"), save("y", "four@acme.test")] });
  await on(h, id, scout);
  const run = await start(h, id);
  assert.deepEqual(await wrote(h, run), { x: CHOSE, y: { ...CHOSE, agentId: "agt_other", threadId: "thr_2", reads: [closed] } }, "the first one read nothing");
  assert.deepEqual((await setOff(h, run))?.reads, [closed]);
});

test("what a Run sets off carries what the agent that wrote a step had read, also when another agent started the Run", async (t) => {
  reads(t)(); // the agent that starts it knows nothing here from a test above
  reads(t, "agt_other", "thr_2");
  const h = harness();
  const id = await made(h, other, nodesOf(typed));
  const { runId } = await h.call("automations.fire", { automationId: id, trigger: "record_change", eventId: nextEvent(), payload: { recordId: "rec_1" }, depth: 0 }, scout);
  assert.deepEqual(findRunLink(h.db, runId)?.chosenBy, CHOSE, "the agent that started it read nothing");
  assert.deepEqual(await setOff(h, runId), { ...CHOSE, reads: [closed] });
});

test("what is made from a template carries what was read for the automation it was saved from, also for somebody who may not see that one", async (t) => {
  const forget = reads(t);
  const h = harness();
  const id = await made(h, scout, nodesOf(typed), null);
  const { definition } = nodesOf(typed);
  forget();
  const install = async (who: unknown): Promise<string> =>
    (await h.call("automations.create", { name: "Made", definition, copyOf: id } as never, { ...(who as object), callerCap: "templates.install" } as never)).automation.id as string;
  const hers = await install(admin);
  await on(h, hers, admin);
  assert.deepEqual((await marks(h, hers))["a"]?.reads, [closed]);
  const agents = await install(other);
  await on(h, agents, other);
  assert.deepEqual((await marks(h, agents))["a"], { ...CHOSE, agentId: "agt_other", threadId: "thr_2", reads: [closed] });
  await assert.rejects(copy(h, id, bob), (e) => /not_found/.test(JSON.stringify(e)), "only a template may name one the caller can not see");
});
