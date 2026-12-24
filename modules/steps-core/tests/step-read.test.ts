// What an agent had read when it chose the words of a step goes along to the post (the chat checks it), beside who the agent is and never in it. A yes counts for the person who gave it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, MiniRun } from "../fixtures/db.ts";
import { node } from "../fixtures/seed.ts";

const what = [{ type: "task", id: "tsk_closed" }];
const reads = [{ ...what[0]!, person: "usr_alice" }];
const AGENT = { agentId: "agt_1", person: "usr_alice", threadId: "thr_1" };
const RUN = { id: "run_t1", label: "Say", automation: "aut_1", defHash: "h1" };

const posted = async (run: object, text: string, answer: object = { ok: true }): Promise<Record<string, unknown>> => {
  const h = harness({}, { run: { ...RUN, ...run } });
  h.callee("automations.step_ask", () => answer);
  h.callee("chat.post", () => ({ messageId: "msg_1" }));
  await new MiniRun(h, [node("p", "post_message", { threadId: "thr_ops", text })], { input: { text: "310k" } }).run();
  return h.only("chat.post")[0]!.opts?.step as never;
};
const FILLED = "{{trigger.input.text}}";

test("the post carries what the agent had read, apart from who it is", async () => {
  const filled = await posted({ chosenBy: { ...AGENT, reads } }, FILLED);
  assert.deepEqual([filled["chosen"], filled["read"]], [AGENT, [{ person: "usr_alice", reads: what }]], "filled in");
  const typed = await posted({ wrote: { ...AGENT, reads } }, "310k");
  assert.deepEqual([typed["wrote"], typed["read"]], [AGENT, [{ person: "usr_alice", reads: what }]], "typed in");
  assert.equal((await posted({ chosenBy: { ...AGENT, reads } }, "typed by the author"))["read"], undefined, "a step that takes nothing from the Run");
});

test("a yes of the person the agent works for covers what it read for them, another person's does not", async () => {
  const run = { chosenBy: { ...AGENT, reads } };
  assert.equal((await posted(run, FILLED, { ok: true, yesOf: "usr_alice" }))["read"], undefined);
  assert.deepEqual((await posted(run, FILLED, { ok: true, yesOf: "usr_bo" }))["read"], [{ person: "usr_alice", reads: what }]);
});

test("what was read for two people goes along for each of them, and one yes covers only its own", async () => {
  const run = { chosenBy: { ...AGENT, reads: [...reads, { type: "task", id: "tsk_bo", person: "usr_bo" }] } };
  const bo = { person: "usr_bo", reads: [{ type: "task", id: "tsk_bo" }] };
  assert.deepEqual((await posted(run, FILLED))["read"], [{ person: "usr_alice", reads: what }, bo]);
  assert.deepEqual((await posted(run, FILLED, { ok: true, yesOf: "usr_alice" }))["read"], [bo]);
});

test("every task a step makes carries what the agent had read, waiting or not", async () => {
  const who = { kind: "person", id: "usr_bo" };
  const steps = [
    node("t", "create_task", { title: FILLED, assigned: who }),
    node("t", "create_task", { title: FILLED, assigned: who, wait: true }),
    node("t", "approval", { title: FILLED, approver: who }),
  ];
  for (const s of steps) {
    const h = harness({}, { run: { ...RUN, chosenBy: { ...AGENT, reads } } });
    h.callee("tasks.create", () => ({ task: { id: "tsk_1", state: "todo" } }));
    h.callee("tasks.get", () => ({ task: { id: "tsk_1", state: "todo" } }));
    await new MiniRun(h, [s], { input: { text: "310k" } }).run();
    assert.deepEqual((h.only("tasks.create")[0]!.opts?.step as { read?: unknown } | undefined)?.read, [{ person: "usr_alice", reads: what }], JSON.stringify(s.input));
  }
});
