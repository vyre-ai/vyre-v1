// Whose word a message step is: a person's only when everything that leads to it is theirs, and looked at first when something from outside may have had a hand in it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, bob, engine, goodDefinition, node } from "../fixtures/seed.ts";
import { at, calc, edit, made, nodesOf, on, nextEvent, scout, start, withCode, type H } from "../fixtures/agent-wrote.ts";
import { consumers, hostCalls } from "../impl.ts";
import type { StepWord } from "../step-word.ts";

const say = (id: string, text: string): unknown => node(id, "post_message", { threadId: "thr_1", text });
const planOf = async (h: H, runId: string): Promise<Record<string, StepWord>> =>
  ((await h.consumer(engine, async (ctx) => hostCalls["automations.run_plan"]!(ctx as never, { runId }))) as { words: Record<string, StepWord> }).words;
/** The run as the timer would start it, or as something else did. */
const ran = async (h: H, id: string, over: Record<string, string | number | null> = { trigger_key: "schedule", origin: "schedule" }): Promise<{ runId: string; words: Record<string, StepWord> }> => {
  const runId = await start(h, id);
  for (const [k, v] of Object.entries(over)) h.db.run(`UPDATE automations_runs SET ${k} = ? WHERE run_id = ?`, v, runId);
  return { runId, words: await planOf(h, runId) };
};
/** An agent's version, with what it had read from outside when it wrote it. */
const agentRead = (h: H, id: string, outside: boolean): void => {
  const v = h.db.all("SELECT n, authors FROM automations_versions WHERE automation_id = ?", id) as { n: number; authors: string }[];
  for (const r of v)
    h.db.run("UPDATE automations_versions SET authors = ? WHERE automation_id = ? AND n = ?", JSON.stringify((JSON.parse(r.authors) as object[]).map((w) => ({ ...w, outside }))), id, r.n);
};

test("a job a person wrote themselves carries their word when the timer starts it", async () => {
  const h = harness();
  const { runId, words } = await ran(h, await made(h, alice, nodesOf(say("p", "@Ada tidy the folder"))));
  assert.deepEqual(words, { p: { person: alice.id, root: `${runId}/p` } });
});

test("a job something else started is looked at first", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(say("p", "@Ada tidy the folder")));
  assert.equal((await ran(h, id, {})).words["p"]?.look, true, "a record changed");
});

test("a message that something fills in is looked at first, also when another step reads it", async () => {
  const h = withCode();
  assert.equal((await ran(h, await made(h, alice, nodesOf(at(calc, "p"), say("p", "Do {{ steps.calc.out.result.email }}"))))).words["p"]?.look, true);
});

test("a job an agent wrote is the word of the person who turned it on, and is looked at unless the agent had read nothing from outside", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(say("p", "@Ada tidy the folder")), alice);
  agentRead(h, id, true);
  assert.deepEqual([(await ran(h, id)).words["p"]?.person, (await ran(h, id)).words["p"]?.look], [alice.id, true]);
  agentRead(h, id, false);
  assert.deepEqual([(await ran(h, id)).words["p"]?.person, (await ran(h, id)).words["p"]?.look], [alice.id, undefined]);
});

test("it is nobody's word when another person or an unknown hand had a part in it, an agent chose it, or another job started it", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(at(say("p", "one"), "q"), say("q", "two")));
  assert.deepEqual(Object.keys((await ran(h, id)).words), ["p", "q"]);
  for (const over of [{ depth: 1 }, { origin: "agent:agt_scout" }, { origin: "journey:jrn_1" }, { origin: "server" }] as Record<string, string | number>[])
    assert.deepEqual((await ran(h, id, { trigger_key: "schedule", ...over })).words, {}, JSON.stringify(over));
  h.db.run("UPDATE automations_versions SET authors = replace(authors, ?, ?) WHERE automation_id = ?", alice.id, bob.id, id);
  assert.deepEqual((await ran(h, id)).words, {}, "somebody else wrote it");
  h.db.run("UPDATE automations_versions SET authors = '[]' WHERE automation_id = ?", id);
  assert.deepEqual((await ran(h, id)).words, {}, "nobody knows who wrote it");
});

test("a change the server made in answer to something else gives nobody's word; the same change by a person does", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(say("p", "@Ada tidy the folder")));
  const heard = async (more: object): Promise<Record<string, StepWord>> => {
    const rows = () => (h.db.all("SELECT run_id FROM automations_runs WHERE automation_id = ?", id) as { run_id: string }[]).map((r) => r.run_id);
    const before = rows();
    const event = { id: nextEvent(), name: "record.updated", payload: { recordId: "rec_1", type: "contact", fields: { status: "won" }, prev: { status: "new" }, version: 3 }, ...more };
    await h.consumer(engine, (ctx) => consumers["automations.triggers"].run(ctx as never, event as never));
    const fresh = rows().filter((r) => !before.includes(r));
    assert.equal(fresh.length, 1);
    return planOf(h, fresh[0]!);
  };
  assert.equal((await heard({}))["p"]?.look, true);
  assert.deepEqual(await heard({ byServer: true }), {});
});

test("a chat message a program on the server wrote gives nobody's word, and a mail still gives one that is looked at", async () => {
  const h = harness();
  const origins = async (name: string, trigger: string, payload: object): Promise<unknown[]> => {
    const id = await made(h, alice, { name: trigger, definition: goodDefinition({ triggers: [{ key: trigger }], nodes: [say("p", "@Ada tidy the folder")] } as never) });
    await h.consumer(engine, (ctx) => consumers["automations.triggers"].run(ctx as never, { id: nextEvent(), name, payload, byServer: true } as never));
    return (h.db.all("SELECT origin FROM automations_runs WHERE automation_id = ?", id) as { origin: unknown }[]).map((r) => r.origin);
  };
  assert.deepEqual(await origins("message.received", "chat_message", { threadId: "thr_1", messageId: "msg_1", text: "hello" }), ["server"]);
  assert.deepEqual(await origins("mail.received", "email_received", { messageId: "mail_1", from: "a@b.test", subject: "hello" }), [null]);
});

test("what an agent changed later is not the person's until they turn it on again", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(say("p", "one")));
  await edit(h, id, scout, { nodes: [say("p", "something else")] });
  await on(h, id);
  agentRead(h, id, true);
  assert.equal((await ran(h, id)).words["p"]?.look, true);
});

test("the saved words are told with their blanks open, to that person only, and only for a message step", async () => {
  const h = withCode();
  const { runId } = await ran(h, await made(h, alice, nodesOf(at(calc, "p"), say("p", "Do {{ steps.calc.out.result.email }}"))));
  const words = (root: string, who: unknown = alice): Promise<unknown> => h.consumer(who as never, async (ctx) => hostCalls["automations.step_words"]!(ctx as never, { root }));
  assert.deepEqual(await words(`${runId}/p`), { text: "Do {{ steps.calc.out.result.email }}" });
  for (const [root, who] of [[`${runId}/p`, bob], [`${runId}/p`, scout], [`${runId}/calc`, alice], ["run_none/p", alice], [runId, alice]] as [string, unknown][])
    assert.deepEqual(await words(root, who), {}, root);
});
