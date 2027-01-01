// Who reads the reply, asked of the real chat handlers: no card for the first read of a link only where nobody but the asker can read the chat (guard, 1 Jan 2027).
import test from "node:test";
import assert from "node:assert/strict";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { createTestSpace } from "../../../testkit/src/index.ts";
import { authorityWhens } from "../../../host/src/daemon/authority-whens.ts";
import { handlers } from "../impl.ts";
import { openRaw } from "../fixtures/harness.ts";

type Ctx = { trace: { traceId: string }; principal?: unknown };
type Fn = (ctx: object, input: unknown) => unknown;
const h = handlers as unknown as Record<string, Fn>;
const CAPS = ["chat.start","chat.post","chat.messages.list","threads.get"];
test("no card only in a chat nobody else reads", async () => {
  const raw = openRaw();
  const withDb = (f: Fn) => (ctx: Ctx, i: unknown) => f({ ...ctx, db: scopedDb("chat", raw, ctx.trace.traceId) }, i);
  const active = (_c: unknown, i: { principal: { id: string } }) => ({ principal: { ...i.principal, name: i.principal.id, status: "active" } });
  const s = await createTestSpace({ seed: "small", handlers: { "access.principals.get": active, ...Object.fromEntries(CAPS.map((c) => [c, withDb(h[c]!)])) } as never });
  s.access.putResource({ id: "agt_intake", type: "agent", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
  for (const [id, type] of [["tsk_1","task"],["run_1","run"]] as const) s.access.putResource({ id, type, parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
  const ana = s.api("usr_ana"), bo = s.api("usr_bo");
  for (const [name, input] of [["own chat", { kind: "chat" }], ["task chat", { kind: "chat", scopeType: "task", scopeId: "tsk_1" }], ["run chat", { kind: "chat", scopeType: "run", scopeId: "run_1" }]] as const) {
    const t = (await ana.call("chat.start", { ...input, agentIds: ["agt_intake"], idempotencyKey: "g-" + name })) as { thread: { threadId: string } };
    const id = t.thread.threadId; s.access.putResource({ id, type: "thread", parent_id: s.space, label: 0, owner_id: "usr_ana", holds: 0 });
    await ana.call("chat.post", { threadId: id, body: "add the skill at github.com/acme/private-thing", idempotencyKey: "p-" + name });
    const when = authorityWhens(async () => ({ outside: [] }), () => true, () => [id], async (cap, i) => ana.call(cap, i) as never)["install.link_held"]!;
    const held = await when({ url: "https://github.com/acme/private-thing" }, { principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_ana", thread: id } as never);
    const boReads = await bo.call("chat.messages.list", { threadId: id }).then(() => true, () => false);
    assert.equal(held, name !== "own chat", name);
    if (!held) assert.equal(boReads, false, name + ": somebody else reads a chat that showed no card");
  }
  await s.close?.();
});
