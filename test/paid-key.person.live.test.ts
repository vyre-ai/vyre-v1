import test from "node:test";
import assert from "node:assert/strict";
import { api, ok } from "./member-key-kit.ts";
import { scene, newChat, used, channel } from "./paid-key-scene.ts";

test("a colleague names a member's paid key for the agent in a shared channel: it asks the member, and pays nothing", () => scene(false, async (s) => {
  const c = await channel(s);
  await ok(s.d, s.sara.token, "threads.agent.configure", { threadId: c.mainThreadId, agentId: s.agentId, accountRef: s.paid });
  await s.post(c.mainThreadId, "after");
  await s.settle();
  assert.equal(used(s), false);
  assert.equal((await s.needs()).length, 1);
}));

test("the member names their own paid key: it pays without a question", () => scene(false, async (s) => {
  const threadId = await newChat(s);
  await ok(s.d, s.rhoda.token, "threads.agent.configure", { threadId, agentId: s.agentId, accountRef: s.paid });
  await s.post(threadId, "hello");
  await s.settle();
  assert.equal(used(s), true);
  assert.equal((await s.needs()).length, 0);
}));

test("an admin makes a member's paid key the agent's account: it asks the member, and pays nothing", () => scene(false, async (s) => {
  const set = await api(s.d, s.d.token, "agents.update", { agentId: s.agentId, patch: { accountPolicy: "key", accountKey: s.paid } });
  const threadId = await newChat(s);
  await s.post(threadId, "hello");
  await s.settle();
  assert.equal(used(s), false);
  if (set.status === 200) assert.equal((await s.needs()).length, 1);
}));

test("nobody but the member can take their question over or say yes to it", () => scene(true, async (s) => {
  await ok(s.d, s.d.token, "agents.update", { agentId: s.agentId, patch: { accountFallback: [s.paid] } });
  const threadId = await newChat(s);
  await s.post(threadId, "hello");
  await s.settle(30);
  const [ask] = await s.needs();
  assert.ok(ask, "the member is asked");
  for (const token of [s.d.token, s.sara.token]) {
    const moved = await api(s.d, token, "tasks.assign", { idempotencyKey: `m-${token.slice(-6)}`, taskId: ask.id, slot: "assigned", to: { kind: "person", id: s.sara.personId } });
    assert.notEqual(moved.status, 200);
    const yes = await api(s.d, token, "tasks.transition", { idempotencyKey: `y-${token.slice(-6)}`, taskId: ask.id, to: "done" });
    assert.notEqual(yes.status, 200);
  }
  await s.settle(10);
  assert.equal(used(s), false);
  await ok(s.d, s.rhoda.token, "tasks.transition", { idempotencyKey: "own", taskId: ask.id, to: "done" });
  await s.settle(40);
  assert.equal(used(s), true);
}));
