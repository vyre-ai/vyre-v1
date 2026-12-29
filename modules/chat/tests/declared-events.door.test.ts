// Commands that failed with "Something went wrong" because they wrote a line in a chat without saying so: run through the real invoke pipeline, which refuses an event a command did not declare.
import test from "node:test";
import assert from "node:assert/strict";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { createTestSpace } from "../../../testkit/src/index.ts";
import { handlers } from "../impl.ts";
import { addAgent, insertThread } from "../projections.ts";
import { openRaw } from "../fixtures/harness.ts";

type Fn = NonNullable<NonNullable<Parameters<typeof createTestSpace>[0]>["handlers"]>[string];
const h = handlers as unknown as Record<string, Fn>;
const AGENT = "agt_intake";

async function world() {
  const raw = openRaw();
  const withDb =
    (name: string): [string, Fn] => [name, (ctx, input) => h[name]!({ ...ctx, db: scopedDb("chat", raw, ctx.trace.traceId) }, input)];
  const active: Fn = (_ctx, i) => {
    const { principal } = i as { principal: { id: string } };
    return { principal: { ...principal, name: principal.id, status: "active" } };
  };
  const agent: Fn = () => ({ agent: { agentId: AGENT, name: "Intake" } });
  const s = await createTestSpace({
    seed: "small",
    handlers: {
      "access.principals.get": active,
      "agents.get": agent,
      ...Object.fromEntries(["chat.start", "chat.note_offer.make", "channels.create", "channels.agents.remove", "threads.add_agent"].map(withDb)),
    },
  });
  s.access.putPrincipal({ id: AGENT, kind: "agent", status: "active", name: "Intake" });
  s.access.addPrincipalRole({ holder: AGENT, role: "member" });
  s.access.putResource({ id: AGENT, type: "agent", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
  const see = (id: string) => s.access.putResource({ id, type: "thread", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
  return { s, raw, see, ana: s.api("usr_ana"), intake: s.api({ id: AGENT, kind: "agent", actingFor: "usr_ana" }) };
}

test("an agent can offer to save something as a note", async () => {
  const { s, see, ana, intake } = await world();
  try {
    const made = (await ana.call("chat.start", { kind: "chat", agentIds: [AGENT], idempotencyKey: "a-1" })) as { thread: { threadId: string } };
    // the test server keeps no seat list for agents: the chat is put down as the agent's own, which is how it passes the access check here
    s.access.putResource({ id: made.thread.threadId, type: "thread", parent_id: s.space, label: 0, owner_id: AGENT, holds: 0 });
    const out = (await intake.call("chat.note_offer.make", { threadId: made.thread.threadId, title: "Form link", body: "example.com/form", topic: "intake form", idempotencyKey: "a-2" })) as { offered: boolean };
    assert.equal(out.offered, true);
  } finally {
    await s.close();
  }
});

test("an agent taken out of a channel can be added again to one of its older chats", async () => {
  const { s, raw, see, ana } = await world();
  try {
    const { channel } = (await ana.call("channels.create", { name: "ops", visibility: "invite", agentIds: [AGENT], idempotencyKey: "b-1" })) as { channel: { channelId: string; mainThreadId: string } };
    s.access.putResource({ id: channel.channelId, type: "channel", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
    see(channel.mainThreadId);
    // an older chat under the channel that the agent was in: taking it out of the channel takes it out of this one too
    const db = scopedDb("chat", raw, "setup");
    const setup = { db, now: () => Date.now(), principal: { kind: "person", id: "usr_ana" }, trace: { traceId: "setup" } } as never;
    const older = insertThread(setup, { kind: "chat", title: "older", parentThreadId: channel.mainThreadId, listed: false }).id;
    see(older);
    addAgent(setup, older, { agentId: AGENT, mode: "listen", addedBy: "usr_ana" });
    await ana.call("channels.agents.remove", { channelId: channel.channelId, agentId: AGENT, idempotencyKey: "b-2" });
    const out = (await ana.call("threads.add_agent", { threadId: older, agentId: AGENT, idempotencyKey: "b-3" })) as { thread: { agents: { agentId: string }[] } };
    assert.deepEqual(out.thread.agents.map((a) => a.agentId), [AGENT]);
  } finally {
    await s.close();
  }
});
