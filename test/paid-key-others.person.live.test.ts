import test from "node:test";
import assert from "node:assert/strict";
import { api, ok, SPACE_KEY, vendor } from "./member-key-kit.ts";
import { scene, used, channel } from "./paid-key-scene.ts";

// The same rule on the ways round it: shortening a chat, and an agent kept to another key.
test("a colleague points a shared chat at a member's paid key and the member shortens it: the key pays nothing", () => scene(false, async (s) => {
  const c = await channel(s);
  await s.post(c.mainThreadId, "before");
  await s.settle();
  await ok(s.d, s.sara.token, "threads.agent.configure", { threadId: c.mainThreadId, agentId: s.agentId, accountRef: s.paid });
  s.tried.length = 0;
  await api(s.d, s.rhoda.token, "engine.compact", { idempotencyKey: "short-1", threadId: c.mainThreadId, agentId: s.agentId });
  await s.settle(20);
  assert.equal(used(s), false);
}));

test("the agent is kept to a company key and a colleague names the member's only key: it asks the member, and pays nothing", () => scene(false, async (s) => {
  const v = await vendor();
  try {
    const ep = await ok(s.d, s.d.token, "providers.custom_add", { name: "Stub Go", baseUrl: v.base, apiKey: SPACE_KEY, scope: "mine" });
    await ok(s.d, s.d.token, "providers.space_key.set", { providerKey: (ep.endpoint as { key: string }).key, apiKey: SPACE_KEY });
    const rows = (await ok(s.d, s.rhoda.token, "engine.accounts.list", {})).accounts as Array<{ ref: string }>;
    const company = rows.find((a) => a.ref !== s.paid)!.ref;
    await ok(s.d, s.d.token, "agents.update", { agentId: s.agentId, patch: { accountPolicy: "key", accountKey: company } });
    const c = await channel(s);
    await ok(s.d, s.sara.token, "threads.agent.configure", { threadId: c.mainThreadId, agentId: s.agentId, accountRef: s.paid });
    await s.post(c.mainThreadId, "after");
    await s.settle();
    assert.equal(used(s), false);
    assert.equal((await s.needs()).length, 1);
  } finally { await v.close(); }
}, true));

const yesTo = async (s: Parameters<Parameters<typeof scene>[1]>[0]): Promise<void> => {
  const [ask] = await s.needs();
  assert.ok(ask, "the member is asked");
  await ok(s.d, s.rhoda.token, "tasks.transition", { idempotencyKey: "yes-1", taskId: ask.id, to: "done" });
  await s.settle(40);
};
/** A shared channel with talk in it, where a colleague then points the agent at the member's paid key. */
const pointed = async (s: Parameters<Parameters<typeof scene>[1]>[0], name: string): Promise<string> => {
  const made = await ok(s.d, s.d.token, "channels.create", { name, visibility: "public", memberIds: [s.rhoda.personId, s.sara.personId], agentIds: [s.agentId] });
  const threadId = (made.channel as { mainThreadId: string }).mainThreadId;
  await s.post(threadId, "before");
  await s.settle();
  await ok(s.d, s.sara.token, "threads.agent.configure", { threadId, agentId: s.agentId, accountRef: s.paid });
  return threadId;
};
const shorten = async (s: Parameters<Parameters<typeof scene>[1]>[0], threadId: string): Promise<boolean> => {
  s.tried.length = 0;
  const r = await api(s.d, s.rhoda.token, "engine.compact", { idempotencyKey: `short-${threadId}`, threadId, agentId: s.agentId });
  await s.settle(20);
  return used(s);
};

test("the member says yes in one chat: the paid key pays there, and no other chat", () => scene(false, async (s) => {
  const yes = await pointed(s, "launch");
  await s.post(yes, "after");
  await s.settle();
  s.tried.length = 0;
  await yesTo(s);
  assert.equal(used(s), true, "the chat that got the yes runs on it");
  const other = await pointed(s, "other");
  assert.equal(await shorten(s, other), false, "shortening another chat is not covered by that yes");
  s.tried.length = 0;
  await s.post(other, "after");
  await s.settle();
  assert.equal(used(s), false, "nor is a message there");
  assert.equal((await s.needs()).length, 2, "the member is asked again: the answered question and a new one");
}));

test("the agent is on another company's model and a colleague names the member's only key: it asks the member, and pays nothing", () => scene(false, async (s) => {
  await ok(s.d, s.d.token, "agents.update", { agentId: s.agentId, patch: { model: "gpt-6.1-sol" } });
  const c = await channel(s);
  await ok(s.d, s.sara.token, "threads.agent.configure", { threadId: c.mainThreadId, agentId: s.agentId, accountRef: s.paid });
  await s.post(c.mainThreadId, "after");
  await s.settle();
  assert.equal(used(s), false);
  assert.equal((await s.needs()).length, 1);
}, true));
