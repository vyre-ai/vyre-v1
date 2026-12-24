// What an agent read counts for its helpers, the agent it hands work to, and back: words from a closed chat do not get out that way (Guard, 24 Dec).
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { ANSWER, asked, bodies, carry, fresh, helperOf, key, qs, settle, setup, start, turn, world } from "./carried-words-kit.ts";
import type { Call, Task, Opened, World } from "./carried-words-kit.ts";

test("a clean helper writes to a person with no question", { timeout: 400_000 }, () => world(async (w) => {
  const { noah } = await setup(w);
  const c = await fresh(w);
  w.orders.set("901", [carry(w, "clean by helper")]);
  await turn(w, c, start(c, "901"));
  await settle(w, "the helper wrote", async () => (await noah()).includes("clean by helper"));
  assert.equal((await qs(w)).length, 0);
}));

test("after the agent read a closed chat, its helper asks before it writes", { timeout: 400_000 }, () => world(async (w) => {
  const { call, src, noah } = await setup(w);
  const c = await fresh(w);
  w.orders.set("902", [carry(w, "sourcewords by helper")]);
  await turn(w, c, ["chat_messages_list", { threadId: src.mainThreadId }], start(c, "902", "sourcewords one"));
  const first = await qs(w);
  for (const t of first) await call("tasks.act", { taskId: t.id, action: "approve", ...key() });
  await settle(w, "the helper wrote or asked", async () => (await noah()).includes("sourcewords by helper") || (await qs(w)).length > 0);
  assert.ok(!(await noah()).includes("sourcewords by helper"), "Noah got the words with no question about them");
  assert.equal((await qs(w)).length, 1);
}));

test("after a helper read a closed chat, the agent asks before it writes", { timeout: 400_000 }, () => world(async (w) => {
  const { src, noah } = await setup(w);
  const c = await fresh(w);
  w.orders.set("903", [["chat_messages_list", { threadId: src.mainThreadId }]]);
  await turn(w, c, start(c, "903"));
  await settle(w, "the helper answered", async () => (await helperOf(w, c)).length > 0 && (await bodies(w, w.owner.token, (await helperOf(w, c))[0].threadId)).some((b) => /TOOL RESULT/.test(b)));
  await turn(w, c, carry(w, "sourcewords from helper"));
  await settle(w, "the agent wrote or asked", async () => (await noah()).includes("sourcewords from helper") || (await qs(w)).length > 0);
  assert.ok(!(await noah()).includes("sourcewords from helper"), "Noah got the words with no question about them");
  // one question about writing. The stand-in model also repeats its first order when the helper answers, and that second helper asks too.
  assert.equal((await asked(w)).filter((cap) => cap === "chat.start").length, 1);
}));

test("after the agent read a closed chat, the agent it hands work to asks before it writes", { timeout: 400_000 }, () => world(async (w) => {
  const { call, src, noah } = await setup(w);
  const other = (await call<{ agent: { agentId: string } }>("agents.create", { name: "Second", role: "Helps", sharing: "everyone" })).agent.agentId;
  const c = await fresh(w);
  w.orders.set("904", [carry(w, "sourcewords handed on")]);
  await turn(w, c, ["chat_messages_list", { threadId: src.mainThreadId }], ["handoff", { threadId: c, toAgentId: other, note: "Order 904 please sourcewords one", ...key() }]);
  for (const t of await qs(w)) await call("tasks.act", { taskId: t.id, action: "approve", ...key() });
  await settle(w, "the second agent wrote or asked", async () => (await noah()).includes("sourcewords handed on") || (await qs(w)).length > 0);
  assert.ok(!(await noah()).includes("sourcewords handed on"), "Noah got the words with no question about them");
  assert.ok((await asked(w)).includes("chat.start"));
}));
