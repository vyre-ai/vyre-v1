// The cross on a question card: what Ivan did. He put a question away; no message was sent and no agent was woken, its task left the list, and the agent reads it at its next turn. An offer never waits.
import test from "node:test";
import assert from "node:assert/strict";
import { INTAKE, contractErrors, failure, harness } from "../fixtures/harness.ts";
import { questionAsk } from "../handlers/g24d.ts";
import { owedCards } from "../handlers/owed.ts";
import { questionPutAway } from "../handlers/put-away.ts";
import { start } from "../handlers/thread.ts";

const tasks: unknown[] = [];
const said: unknown[] = [];
const world = () => harness({ calls: { "tasks.create": (i) => (tasks.push(i), { task: { id: "tsk_q1" } }), "chat.post": (i) => (said.push(i), {}) } });
const chat = async (hn: ReturnType<typeof world>) => (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;

test("the cross closes the card, takes its task off the list, says nothing and hands the agent a note for its next turn", async () => {
  const hn = world();
  const threadId = await chat(hn);
  const q = await questionAsk(hn.agent(), { threadId, prompt: "Which firm should I file this for?", mode: "free" });
  const before = said.length;
  assert.deepEqual(contractErrors("chat.question.put_away", "in", { threadId, blockId: q.blockId }), []);
  const out = await questionPutAway(hn.ctx, { threadId, blockId: q.blockId! });
  assert.deepEqual(contractErrors("chat.question.put_away", "out", out), []);
  assert.equal(out.putAway, true);
  assert.equal(hn.rows("SELECT state FROM chat_block WHERE id = ?", q.blockId)[0]!["state"], "done");
  assert.equal(said.length, before, "no message, so nothing wakes");
  assert.equal(hn.named("block.answered").length, 0, "and no answer");
  const gone = hn.named("block.withdrawn").find((e) => e.payload["blockId"] === q.blockId)!;
  assert.equal(gone.payload["agentId"], INTAKE);
  assert.match(String(gone.payload["note"]), /put away .*Which firm should I file this for\?/);
  assert.deepEqual(await questionPutAway(hn.ctx, { threadId, blockId: q.blockId! }), { putAway: false }, "once");
});

test("an agent can not put a question away", async () => {
  const hn = world();
  const threadId = await chat(hn);
  const q = await questionAsk(hn.agent(), { threadId, prompt: "Which firm should I file this for?", mode: "free" });
  assert.equal(await failure(() => questionPutAway(hn.agent(), { threadId, blockId: q.blockId! })), "validation.precondition_failed");
  assert.equal(hn.rows("SELECT state FROM chat_block WHERE id = ?", q.blockId)[0]!["state"], "waiting");
});

test("an offer is on the card but on nobody's list and nothing counts it as waiting", async () => {
  const hn = world();
  const threadId = await chat(hn);
  const before = tasks.length;
  const o = await questionAsk(hn.agent(), { threadId, prompt: "Want me to file the letter too?", mode: "single", options: [{ key: "y", label: "Yes" }] });
  assert.deepEqual(contractErrors("chat.question.ask", "out", o), []);
  assert.equal(o.offer, true, "the caller is told it does not wait");
  assert.equal(tasks.length, before, "no task");
  assert.equal(hn.named("block.waiting").length, 0, "no waiting");
  assert.equal(owedCards(hn.rows("SELECT data FROM chat_block WHERE state = 'waiting'")).length, 0);
  const real = await questionAsk(hn.agent(), { threadId, prompt: "Which firm should I file this for?", mode: "free" });
  assert.equal(real.offer, undefined);
  assert.equal(tasks.length, before + 1);
  assert.equal(owedCards(hn.rows("SELECT data FROM chat_block WHERE state = 'waiting'")).length, 1);
});
