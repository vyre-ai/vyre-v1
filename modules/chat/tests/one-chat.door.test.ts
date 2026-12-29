// Opening your one chat through the real invoke pipeline, when an older chat is taken over and named: the door refuses any event a command did not declare, which the handler tests never see.
import test from "node:test";
import assert from "node:assert/strict";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { createTestSpace } from "../../../testkit/src/index.ts";
import { handlers } from "../impl.ts";
import { openRaw } from "../fixtures/harness.ts";

type Fn = NonNullable<NonNullable<Parameters<typeof createTestSpace>[0]>["handlers"]>[string];
const h = handlers as unknown as Record<string, Fn>;

test("pressing an agent opens the older chat you have with it, under the agent name", async () => {
  const raw = openRaw();
  const withDb =
    (f: Fn): Fn =>
    (ctx, input) =>
      f({ ...ctx, db: scopedDb("chat", raw, ctx.trace.traceId) }, input);
  const active: Fn = (_ctx, i) => {
    const { principal } = i as { principal: { id: string } };
    return { principal: { ...principal, name: principal.id, status: "active" } };
  };
  const agent: Fn = () => ({ agent: { agentId: "agt_intake", name: "Intake" } });
  const s = await createTestSpace({
    seed: "small",
    handlers: { "access.principals.get": active, "agents.get": agent, "chat.start": withDb(h["chat.start"]!), "threads.main": withDb(h["threads.main"]!) },
  });
  try {
    s.access.putResource({ id: "agt_intake", type: "agent", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
    const ana = s.api("usr_ana");
    const older = (await ana.call("chat.start", { kind: "chat", agentIds: ["agt_intake"], title: "Pricing for spring", idempotencyKey: "od-1" })) as { thread: { threadId: string } };
    s.access.putResource({ id: older.thread.threadId, type: "thread", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
    const main = (await ana.call("threads.main", { agentId: "agt_intake", idempotencyKey: "od-2" })) as { thread: { threadId: string; title?: string } };
    assert.equal(main.thread.threadId, older.thread.threadId);
    assert.equal(main.thread.title, "Intake");
  } finally {
    await s.close();
  }
});
