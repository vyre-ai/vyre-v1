// Whether an alarm may still answer in the chat it was set in: each rule that says no, one by one. An alarm that gets this wrong puts its answer where its owner, or nobody, can read it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { mayWrite } from "../handlers/may-write.ts";
import { insertThread } from "../projections.ts";
import { ARCHIVED_REASON } from "../../../lib/archived-line.ts";
import { DANA, INTAKE, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
async function world() {
  const hn = harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [] }),
    },
  });
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() });
  return { hn, id: thread.threadId as string };
}
const ask = (hn: Harness, threadId: string) => mayWrite(hn.ctx, { threadId, agentId: INTAKE });
const answers = (hn: Harness, said: { effect: string; reason?: string }) => Object.assign(hn.ctx, { authorize: () => said });

test("the owner and the agent may still write: the answer goes to the chat", async () => {
  const { hn, id } = await world();
  assert.deepEqual(ask(hn, id), { ok: true, threadId: id });
});

test("an owner who is no longer in the chat may not have the answer put there", async () => {
  const { hn, id } = await world();
  assert.notEqual(hn.ctx.principal.id, "usr_somebody_else");
  hn.ctx.principal = { kind: "person", id: "usr_somebody_else" };
  assert.deepEqual(ask(hn, id), { ok: false, why: "you" });
});

test("a no from the door is a no, though the owner still sits in the chat", async () => {
  const { hn, id } = await world();
  assert.equal(hn.ctx.principal.id, DANA);
  answers(hn, { effect: "deny" });
  assert.deepEqual(ask(hn, id), { ok: false, why: "you" });
});

test("a chat of an archived project takes no answer", async () => {
  const { hn, id } = await world();
  answers(hn, { effect: "deny", reason: ARCHIVED_REASON });
  assert.deepEqual(ask(hn, id), { ok: false, why: "archived_project" });
});

test("a closed chat takes no answer", async () => {
  const { hn, id } = await world();
  await h["threads.close"]!(hn.ctx, { threadId: id });
  assert.deepEqual(ask(hn, id), { ok: false, why: "closed" });
});

test("an archived channel takes no answer", async () => {
  const { hn } = await world();
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "ovens", visibility: "invite", idempotencyKey: k() });
  await h["channels.agents.add"]!(hn.ctx, { channelId: channel.channelId, agentId: INTAKE });
  assert.equal(ask(hn, channel.mainThreadId).ok, true);
  await h["channels.archive"]!(hn.ctx, { channelId: channel.channelId });
  assert.deepEqual(ask(hn, channel.mainThreadId), { ok: false, why: "archived" });
});

test("an alarm set inside a helper's work answers in the chat above it", async () => {
  const { hn, id } = await world();
  const helper = insertThread(hn.ctx, { kind: "helper", parentThreadId: id, listed: false }).id;
  assert.deepEqual(ask(hn, helper), { ok: true, threadId: id });
});
