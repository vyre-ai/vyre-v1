// Who typed the words of a step goes along to the chat, also after a person turned the Automation on. What the step may do is another question: a person's yes still settles that.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, engine, node } from "../fixtures/seed.ts";
import { at, edit, made, nodesOf, scout, start, type H } from "../fixtures/agent-wrote.ts";
import { hostCalls } from "../impl.ts";

const say = (id: string, text: string, threadId = "thr_1"): unknown => node(id, "post_message", { threadId, text });
const plan = async (h: H, id: string): Promise<{ wrote: object; typedBy: object }> => {
  const runId = await start(h, id);
  return (await h.consumer(engine, async (ctx) => hostCalls["automations.run_plan"]!(ctx as never, { runId }))) as never;
};

test("an agent's words stay the agent's after a person turned the job on, and the person's yes still counts", async () => {
  const h = harness();
  const p = await plan(h, await made(h, scout, nodesOf(say("p", "Good morning")), alice));
  assert.deepEqual([p.typedBy, p.wrote], [{ p: "agt_scout" }, {}]);
});

test("words a person typed are theirs", async () => {
  const h = harness();
  assert.deepEqual((await plan(h, await made(h, alice, nodesOf(say("p", "Good morning"))))).typedBy, {});
});

test("of two steps only the agent's own names it, and a step a person writes anew is theirs", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(at(say("p", "one"), "q"), say("q", "two")), alice);
  const version = (await h.call("automations.get", { automationId: id }, alice)).automation.version as number;
  await h.call("automations.update", { automationId: id, expectedVersion: version, ...nodesOf(at(say("p", "one"), "q"), say("q", "my own words")) } as never, alice);
  assert.deepEqual((await plan(h, id)).typedBy, { p: "agt_scout" });
});

test("a person who only picks another chat did not type the agent's words", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(say("p", "Good morning")), alice);
  await edit(h, id, alice, { nodes: [say("p", "Good morning", "thr_2")] });
  assert.deepEqual((await plan(h, id)).typedBy, { p: "agt_scout" });
  await edit(h, id, alice, { nodes: [say("p", "Hello from me", "thr_2")] });
  assert.deepEqual((await plan(h, id)).typedBy, {}, "new words are the person's");
});

test("an agent that only picks another chat did not type the person's words", async () => {
  const h = harness();
  const id = await made(h, alice, nodesOf(say("p", "Good morning")));
  await edit(h, id, scout, { nodes: [say("p", "Good morning", "thr_2")] });
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.deepEqual((await plan(h, id)).typedBy, {});
});

test("a job an agent wrote before agents were told that a message starts no work goes on as it did, until an agent writes the words anew", async () => {
  const h = harness();
  const id = await made(h, scout, nodesOf(say("p", "Read my mail")), alice);
  h.db.run("UPDATE automations_versions SET authors = replace(authors, ',\"told\":true', '') WHERE automation_id = ?", id);
  assert.deepEqual((await plan(h, id)).typedBy, {});
  await edit(h, id, scout, { nodes: [say("p", "Read my mail", "thr_2")] });
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.deepEqual((await plan(h, id)).typedBy, {}, "only another chat: still the old words");
  await edit(h, id, scout, { nodes: [say("p", "You have mail", "thr_2")] });
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.deepEqual((await plan(h, id)).typedBy, { p: "agt_scout" });
});
