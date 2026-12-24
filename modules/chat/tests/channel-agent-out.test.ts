// An agent taken out of a channel is out of every thread under it too (lead, 23 Dec): what it was given there ends, and it is not back by itself when it is added to the channel again.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addAgent, addMember, agentsOf, insertThread } from "../projections.ts";
import { DRAFTER, INTAKE, LEO, assertEventsConform, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `o${++n}`;

async function world() {
  const hn = harness();
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "ops", visibility: "invite", agentIds: [INTAKE], idempotencyKey: k() });
  const under = (parent: string): string => insertThread(hn.ctx, { kind: "chat", title: "older", parentThreadId: parent, listed: false }).id;
  const reply = under(channel.mainThreadId);
  const deeper = under(reply);
  for (const t of [reply, deeper]) addAgent(hn.ctx, t, { agentId: INTAKE, mode: "listen", addedBy: "usr_dana" });
  const own = under(channel.mainThreadId);
  addAgent(hn.ctx, own, { agentId: DRAFTER, mode: "listen", addedBy: "usr_dana" });
  const here = (t: string) => agentsOf(hn.db, t).map((a) => a.agentId);
  return { hn, channel, reply, deeper, own, here };
}

test("taken out of a channel, an agent is out of every thread under it, older ones too", async () => {
  const { hn, channel, reply, deeper, here } = await world();
  hn.clear();
  await h["channels.agents.remove"]!(hn.ctx, { channelId: channel.channelId, agentId: INTAKE });
  for (const t of [channel.mainThreadId, reply, deeper]) assert.deepEqual(here(t), []);
  assert.deepEqual(hn.named("agent.disengaged").map((e) => e.payload["threadId"]).sort(), [channel.mainThreadId, reply, deeper].sort());
  assert.equal(hn.named("channel.agent_removed").length, 1);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("what a thread under the channel gave the agent is taken back, and if that fails the agent stays everywhere", async () => {
  const { hn, channel, reply, here } = await world();
  hn.db.run("UPDATE chat_thread_agent SET grants = ? WHERE thread = ? AND agentId = ?", JSON.stringify([{ type: "record", id: "rec_1" }]), reply, INTAKE);
  const call = hn.ctx.call!;
  const refusing = { ...hn.ctx, call: async (cap: string, i: unknown) => (cap === "access.unshare" ? Promise.reject(new Error("no")) : call.call(hn.ctx, cap, i as never)) } as Harness["ctx"];
  await assert.rejects(h["channels.agents.remove"]!(refusing, { channelId: channel.channelId, agentId: INTAKE }));
  assert.deepEqual([here(channel.mainThreadId), here(reply)], [[INTAKE], [INTAKE]]);
  hn.clear();
  await h["channels.agents.remove"]!(hn.ctx, { channelId: channel.channelId, agentId: INTAKE });
  assert.deepEqual(hn.callLog.filter((c) => c.cap === "access.unshare").map((c) => c.input), [{ resource: { type: "record", id: "rec_1" }, subject: { kind: "agent", id: INTAKE }, source: `chat:${reply}` }]);
});

test("added back to the channel, it is not back in the old threads by itself", async () => {
  const { hn, channel, reply, here } = await world();
  await h["channels.agents.remove"]!(hn.ctx, { channelId: channel.channelId, agentId: INTAKE });
  await h["channels.agents.add"]!(hn.ctx, { channelId: channel.channelId, agentId: INTAKE });
  assert.deepEqual([here(channel.mainThreadId), here(reply)], [[INTAKE], []]);
});

test("an agent that was only ever in a thread is not touched by the channel", async () => {
  const { hn, channel, own, here } = await world();
  await h["channels.agents.remove"]!(hn.ctx, { channelId: channel.channelId, agentId: DRAFTER });
  assert.deepEqual(here(own), [DRAFTER]);
});

test("a person taken out of a private channel no longer reads its older threads, also one they had replied in", async () => {
  const { hn, channel, reply, deeper } = await world();
  await h["channels.members.add"]!(hn.ctx, { channelId: channel.channelId, personIds: [LEO] });
  addMember(hn.ctx, reply, LEO);
  const read = (t: string) => h["chat.messages.list"]!(hn.person(LEO), { threadId: t });
  await read(reply);
  await read(deeper);
  await h["channels.members.remove"]!(hn.ctx, { channelId: channel.channelId, personId: LEO });
  for (const t of [channel.mainThreadId, reply, deeper]) await assert.rejects(read(t), t);
});

test("named again in an old thread, it is brought into that one thread: the thread says who did it, and it reads from that message on", async () => {
  const { hn, channel, reply, here } = await world();
  await h["channels.agents.remove"]!(hn.ctx, { channelId: channel.channelId, agentId: INTAKE });
  const out = await h["chat.post"]!(hn.ctx, { threadId: reply, body: "said while it was out", idempotencyKey: k() });
  const named = await h["chat.post"]!(hn.ctx, { threadId: reply, body: "come and look", mentions: [{ kind: "agent", id: INTAKE }], idempotencyKey: k() });
  assert.deepEqual([here(channel.mainThreadId), here(reply)], [[], [INTAKE]]);
  const from = agentsOf(hn.db, reply)[0]!.fromSeq!;
  assert.ok(from > out.message.threadSeq && from <= named.message.threadSeq, `reads from after what was said while it was out, the naming message included (${from})`);
  const read = (await h["threads.get"]!(hn.ctx, { threadId: reply })).thread.agents.find((x: Loose) => x.agentId === INTAKE);
  assert.equal(read.fromSeq, from, "the thread as the engine reads it says so too, or the agent is handed the channel after all");
  const lines = (await h["chat.messages.list"]!(hn.ctx, { threadId: reply })).messages.filter((m: Loose) => m.kind === "system");
  assert.match(lines.at(-1).body, /^.+ brought .+ into this thread\.$/);
});

test("an agent that was never taken out of the channel is named into a thread as before, with no line and all of the thread", async () => {
  const { hn, reply } = await world();
  await h["chat.post"]!(hn.ctx, { threadId: reply, body: "have a look", mentions: [{ kind: "agent", id: DRAFTER }], idempotencyKey: k() });
  assert.equal(agentsOf(hn.db, reply).find((a) => a.agentId === DRAFTER)?.fromSeq, undefined);
});
