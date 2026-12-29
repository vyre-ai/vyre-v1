// What keeps notifications.act and Away safe (review of the shell capabilities): a person presses, never an agent; a hold of money, keys or code is opened and read, not allowed from the lock screen; Deny is always one press;
// naming a delegate with Away is held for any caller that is not a person; a row says what kind of hold it is.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { registry } from "../../../generated/registry.ts";
import { evalExpr, parseExpr } from "../../../lib/expr/expr.ts";
import { alice, as, bot, sendInput, svc } from "../fixtures/seed.ts";
import { holdKindOf, mayAllowByPress } from "../handlers/hold.ts";

const me = as(alice);
type H = ReturnType<typeof harness>;
const code = async (f: () => Promise<unknown>): Promise<string> => {
  try {
    await f();
  } catch (e) {
    return (e as { error?: { code?: string } }).error?.code ?? String(e);
  }
  return "none";
};
async function ask(h: H, taskId: string, holds: unknown[] | "down") {
  const seen: unknown[] = [];
  h.callee("tasks.act", (i: unknown) => (seen.push(i), { task: {} }));
  h.callee("gate.holds.list", () => {
    if (holds === "down") throw new Error("the Gate is down");
    return { holds };
  });
  await h.call("notifications.send", sendInput({ kind: "approval.requested", data: { title: "x" }, subject: { type: "task", id: taskId } }), as(svc));
  const list = (await h.call("notifications.list", {}, me)).notifications as Array<{ id: string; subject?: { id: string } }>;
  return { id: list.find((n) => n.subject?.id === taskId)!.id, seen };
}

test("the kind of a hold comes from the act and from what the held capability is", () => {
  assert.equal(holdKindOf("send", "mail.send"), "send");
  assert.equal(holdKindOf("pay", "stripe.refund"), "money");
  assert.equal(holdKindOf("approve", "stripe.charge"), "money", "the scope says more than the act");
  assert.equal(holdKindOf("approve", "vault.items.reveal"), "keys");
  assert.equal(holdKindOf("secret_export", "x.y"), "keys");
  assert.equal(holdKindOf("deploy", "sites.deploy"), "code");
  assert.equal(holdKindOf("push_protected", "git.push"), "code");
  assert.equal(holdKindOf("delete", "files.delete"), "delete");
  assert.equal(holdKindOf("approve", "tasks.thing"), "other");
});

test("Allow on a hold of money, keys or code is refused with 'Open it to decide'; Deny is one press; an ordinary hold is allowed", async () => {
  const h = harness();
  const money = await ask(h, "tsk_pay", [{ taskId: "tsk_pay", act: "pay", capName: "stripe.refund" }]);
  assert.equal(await code(() => h.call("notifications.act", { id: money.id, action: "Allow", idempotencyKey: "a" }, me)), "validation.precondition_failed");
  assert.deepEqual(money.seen, [], "nothing was approved");
  assert.deepEqual(await h.call("notifications.act", { id: money.id, action: "Don't allow", idempotencyKey: "b" }, me), { done: true, action: "Don't allow" });
  assert.deepEqual(money.seen, [{ taskId: "tsk_pay", action: "reject" }]);
  for (const [i, hold] of [
    { act: "secret_export", capName: "vault.items.export" },
    { act: "deploy", capName: "sites.deploy" },
  ].entries()) {
    const k = await ask(h, `tsk_k${i}`, [{ taskId: `tsk_k${i}`, ...hold }]);
    assert.equal(await code(() => h.call("notifications.act", { id: k.id, action: "Allow", idempotencyKey: `k${i}` }, me)), "validation.precondition_failed");
    assert.deepEqual(k.seen, []);
  }
  const mail = await ask(h, "tsk_mail", [{ taskId: "tsk_mail", act: "send", capName: "mail.send" }]);
  await h.call("notifications.act", { id: mail.id, action: "Allow", idempotencyKey: "m" }, me);
  assert.deepEqual(mail.seen, [{ taskId: "tsk_mail", action: "approve" }]);
  const plain = await ask(h, "tsk_plain", []);
  await h.call("notifications.act", { id: plain.id, action: "Allow", idempotencyKey: "p" }, me);
  assert.deepEqual(plain.seen, [{ taskId: "tsk_plain", action: "approve" }], "a request that is no hold is ordinary");
});

test("when the Gate cannot be asked what is held, Allow is not pressed; Deny still is", async () => {
  const h = harness();
  const a = await ask(h, "tsk_down", "down");
  assert.equal(await code(() => h.call("notifications.act", { id: a.id, action: "Allow", idempotencyKey: "d1" }, me)), "validation.precondition_failed");
  assert.deepEqual(a.seen, []);
  await h.call("notifications.act", { id: a.id, action: "Deny", idempotencyKey: "d2" }, me);
  assert.deepEqual(a.seen, [{ taskId: "tsk_down", action: "reject" }]);
});

test("an agent, even one acting for the person, cannot press a button on their notification", async () => {
  const h = harness();
  const a = await ask(h, "tsk_agent", []);
  assert.equal(
    await code(() => h.call("notifications.act", { id: a.id, action: "Allow", idempotencyKey: "g" }, as(bot, { actingFor: alice.id }))),
    "permission.role_lacks_permission",
  );
  assert.equal(await code(() => h.call("notifications.act", { id: a.id, action: "Allow", idempotencyKey: "s" }, as(svc))), "permission.role_lacks_permission");
  assert.deepEqual(a.seen, []);
});

test("each list row for a hold says what kind it is, asked of the Gate once for the page", async () => {
  const h = harness();
  const a = await ask(h, "tsk_one", [
    { taskId: "tsk_one", act: "pay", capName: "stripe.refund" },
    { taskId: "tsk_two", act: "send", capName: "mail.send" },
  ]);
  await h.call("notifications.send", sendInput({ kind: "approval.requested", data: { title: "y" }, subject: { type: "task", id: "tsk_two" } }), as(svc));
  await h.call("notifications.send", sendInput({ kind: "approval.requested", data: { title: "z" }, subject: { type: "task", id: "tsk_none" } }), as(svc));
  h.calls.length = 0;
  const rows = (await h.call("notifications.list", {}, me)).notifications as Array<{ subject?: { id: string }; holdKind?: string }>;
  const by = Object.fromEntries(rows.map((r) => [r.subject?.id, r.holdKind]));
  assert.deepEqual(by, { tsk_one: "money", tsk_two: "send", tsk_none: undefined });
  assert.equal(h.callsTo("gate.holds.list").length, 1);
  void a;
});

test("Away is held for any caller that is not a person, with a delegate or without: it hands approvals over or silences interruptions", () => {
  const def = registry.capabilities.find((c) => c.name === "notifications.away.set")!;
  // authority, scope rules, the same condition as every change of who may do what (gate.by_actor: an agent, an outside actor, a tenant service or an Automation step is held; a person is not)
  assert.deepEqual([def.gate?.act, (def.gate as { scope?: string } | undefined)?.scope, def.gate?.when], ["authority", "rules", "gate.by_actor(input)"]);
  // the condition does not look at the input, so a delegate, none, or no end changes nothing about it
  assert.ok(!/input/.test(def.gate!.when!.replace("(input)", "")), "no field of the input is read");
});

test("authority, and every act that is not an ordinary one, is opened and read: the five holds a review named, an unknown act, a missing one", async () => {
  const h = harness();
  const holds = [
    { taskId: "tsk_kit", act: "install", capName: "kits.install" },
    { taskId: "tsk_rules", act: "authority", capName: "gate.rules.set" },
    { taskId: "tsk_upd", act: "authority", capName: "updates.apply" },
    { taskId: "tsk_inv", act: "admit", capName: "members.invites.create" },
    { taskId: "tsk_term", act: "authority", capName: "terminal.open_server" },
    { taskId: "tsk_new", act: "some_new_act", capName: "things.do" },
    { taskId: "tsk_none", capName: "things.do" },
  ];
  for (const hold of holds) {
    const a = await ask(h, hold.taskId, holds);
    assert.equal(await code(() => h.call("notifications.act", { id: a.id, action: "Allow", idempotencyKey: `o-${hold.taskId}` }, me)), "validation.precondition_failed", hold.taskId);
    assert.deepEqual(a.seen, [], `${hold.taskId} was not approved`);
    await h.call("notifications.act", { id: a.id, action: "Deny", idempotencyKey: `n-${hold.taskId}` }, me);
    assert.deepEqual(a.seen, [{ taskId: hold.taskId, action: "reject" }], `${hold.taskId} can always be denied`);
  }
});

test("send, post, delete and an ordinary approval stay one press; so does a hold the Gate says nothing odd about", () => {
  assert.equal(mayAllowByPress("send", "mail.send"), true);
  assert.equal(mayAllowByPress("post", "chat.post"), true);
  assert.equal(mayAllowByPress("delete", "files.delete"), true);
  assert.equal(mayAllowByPress("agent_erase", "agents.erase"), true);
  assert.equal(mayAllowByPress("approve", "tasks.act"), true);
  assert.equal(mayAllowByPress("authority", "anything.at.all"), false, "authority is open for every scope");
  assert.equal(mayAllowByPress("send", "vault.items.share"), false, "an ordinary act on a key is still a key");
  assert.equal(mayAllowByPress("", ""), false);
});

test("a phone that still says Deny, and a notice from before the word changed, both say no", async () => {
  const h = harness();
  const now = await ask(h, "tsk_now", []);
  await h.call("notifications.act", { id: now.id, action: "Deny", idempotencyKey: "w1" }, me);
  assert.deepEqual(now.seen, [{ taskId: "tsk_now", action: "reject" }], "the old word on the new button");
  const old = await ask(h, "tsk_old", []);
  h.ctxFor(null, me).db.run("UPDATE notifications_items SET actions = ? WHERE id = ?", JSON.stringify([{ label: "Allow", cap: "tasks.act" }, { label: "Deny", cap: "tasks.act" }]), old.id);
  await h.call("notifications.act", { id: old.id, action: "Don\u2019t allow", idempotencyKey: "w2" }, me);
  assert.deepEqual(old.seen, [{ taskId: "tsk_old", action: "reject" }], "the new word on the old button");
});
