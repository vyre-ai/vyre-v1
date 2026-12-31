// The quiet line a hook leaves, and its answer (lane l-hooks): the line carries one `hook` block; answering a stop (Allow, Always allow or Deny) marks that block, so the stop stays answered after a reload and
// for everyone who reads the chat. An id that is not a hook line in this chat is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { INTAKE, harness } from "../fixtures/harness.ts";
import { boardLine, hookLine, hookLineResolve, ruleLine } from "../handlers/hook-line.ts";
import { start } from "../handlers/thread.ts";

const chatOf = async (hn: ReturnType<typeof harness>): Promise<string> =>
  (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
// The hooks module writes these lines from inside one of its own capabilities.
const asHooks = (hn: ReturnType<typeof harness>) =>
  ({ ...hn.ctx, depth: 1, callerCap: "hooks.fire", callerModule: "hooks" }) as typeof hn.ctx;
const blockOf = (hn: ReturnType<typeof harness>, messageId: string): Record<string, unknown> =>
  (
    JSON.parse(String(hn.rows("SELECT blocks FROM chat_message WHERE id = ?", messageId)[0]!["blocks"])) as Array<{
      data: Record<string, unknown>;
    }>
  )[0]!.data;

test("answering a stop marks its block, for everyone and after a reload, and carries who answered", async () => {
  const hn = harness({ calls: {} });
  const threadId = await chatOf(hn);
  const { messageId } = hookLine(asHooks(hn), {
    threadId,
    body: "A hook stopped this: no",
    kind: "blocked",
    hookId: "hok_1",
    tool: "mail_send",
  });
  assert.equal(blockOf(hn, messageId)["resolved"], undefined);
  assert.deepEqual(hookLineResolve(asHooks(hn), { threadId, messageId, resolution: "denied", by: "usr_maya" }), {
    ok: true,
  });
  const data = blockOf(hn, messageId);
  assert.deepEqual([data["resolved"], data["resolvedBy"], data["kind"]], ["denied", "usr_maya", "blocked"]);
  hookLineResolve(asHooks(hn), { threadId, messageId, resolution: "always", by: "usr_dana" });
  assert.equal(blockOf(hn, messageId)["resolved"], "always", "the latest answer stands");
});

test("a message that is not a hook line, or is in another chat, is refused", async () => {
  const hn = harness({ calls: {} });
  const threadId = await chatOf(hn);
  const other = await chatOf(hn);
  const { messageId } = hookLine(asHooks(hn), {
    threadId,
    body: "A hook stopped this: no",
    kind: "blocked",
    hookId: "hok_1",
  });
  assert.throws(
    () => hookLineResolve(asHooks(hn), { threadId: other, messageId, resolution: "denied", by: "usr_maya" }),
    /not in this chat/,
  );
  assert.throws(
    () => hookLineResolve(asHooks(hn), { threadId, messageId: "msg_nope", resolution: "denied", by: "usr_maya" }),
    /not in this chat/,
  );
});

test("only Vyre's own services write the line that says why nobody answers: not a person, an agent, an automation, a form or a site", async () => {
  const hn = harness({ calls: {} });
  const threadId = await chatOf(hn);
  const as = (kind: string, id: string) => () =>
    ruleLine({ ...hn.ctx, principal: { kind, id } } as typeof hn.ctx, { threadId, body: "Pretend this came from Vyre" });
  for (const [kind, id] of [
    ["person", "usr_maya"],
    ["agent", INTAKE],
    ["service", "svc_0123456789abcdef0123456789abcdef"],
    ["service", "svc_form_1"],
    ["service", "svc_site_1"],
    ["service", "svc_somebody"],
  ] as const)
    assert.throws(as(kind, id), (e: unknown) => /Only Vyre writes this line/.test(JSON.stringify(e) + String(e)), id);
  assert.equal(hn.rows("SELECT id FROM chat_message WHERE body LIKE 'Pretend%'").length, 0);
  assert.ok(as("service", "svc_engine")().messageId);
  assert.ok(as("service", "svc_host")().messageId);
});

test("a person, an agent or another module cannot write a hook line or say a stop was answered", async () => {
  const hn = harness({ calls: {} });
  const threadId = await chatOf(hn);
  const { messageId } = hookLine(asHooks(hn), { threadId, body: "A hook stopped this: no", kind: "blocked" });
  const nobody = [
    hn.ctx,
    { ...hn.ctx, principal: { kind: "agent", id: INTAKE } },
    { ...hn.ctx, depth: 1, callerCap: "automations.run", callerModule: "automations" },
    // an app a Space installed may name a capability "hooks.something"; it is still not the hooks module
    { ...hn.ctx, depth: 1, callerCap: "hooks.fake", callerModule: "app_x" },
    // the hooks module only passing somebody else's call on is that somebody
    { ...asHooks(hn), forwarded: true },
  ] as Array<typeof hn.ctx>;
  for (const ctx of nobody) {
    assert.throws(() => hookLine(ctx, { threadId, body: "An admin allowed this", kind: "allowed" }), /Only Vyre writes this line/);
    assert.throws(
      () => hookLineResolve(ctx, { threadId, messageId, resolution: "allowed", by: "usr_dana" }),
      /Only Vyre writes this line/,
    );
  }
  assert.equal(hn.rows("SELECT id FROM chat_message WHERE body = ?", "An admin allowed this").length, 0);
  assert.equal(blockOf(hn, messageId)["resolved"], undefined);
});

test("the same reason is said once until an agent answers, and its Try again stands for the newest message", async () => {
  const hn = harness({ calls: {} });
  const threadId = await chatOf(hn);
  const vyre = { ...hn.ctx, principal: { kind: "service", id: "svc_engine" } } as typeof hn.ctx;
  const say = (turnId: string, body = "This Space has no Vyre license yet.") => ruleLine(vyre, { threadId, body, turn: { turnId, code: "engine.no_license" } });
  const first = say("trn_1").messageId;
  assert.equal(say("trn_2").messageId, first, "not said again");
  assert.equal((blockOf(hn, first) as { turnId?: string }).turnId, "trn_2");
  assert.notEqual(say("trn_3", "Your Vyre license has ended.").messageId, first, "another reason is its own line");
  assert.notEqual(say("trn_4").messageId, first, "and after it the first reason is said anew");
});

test("the line that a live board could not be shown is Vyre\x27s own: only the projects module writes it, and nobody else\x27s name is on it", async () => {
  const hn = harness({ calls: {} });
  const threadId = await chatOf(hn);
  assert.throws(() => boardLine(hn.ctx, { threadId }), /Only Vyre/);
  assert.throws(() => boardLine(asHooks(hn), { threadId }), /Only Vyre/);
  const { messageId } = boardLine({ ...hn.ctx, depth: 1, callerModule: "projects" } as typeof hn.ctx, { threadId });
  const row = hn.rows("SELECT author, kind FROM chat_message WHERE id = ?", messageId)[0]!;
  assert.deepEqual([row["author"], row["kind"]], ["svc_host", "quiet"]);
});
