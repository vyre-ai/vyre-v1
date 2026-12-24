// Away with no end and no delegate (the shell's Away), when it began, and pressing a notification's Allow or Deny without opening it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { registry } from "../../../generated/registry.ts";
import { evalExpr, parseExpr } from "../../../lib/expr/expr.ts";
import { HOUR, NOW, alice, as, bob, sendInput, svc } from "../fixtures/seed.ts";

const me = as(alice);
const send = (h: ReturnType<typeof harness>, over: Record<string, unknown> = {}): Promise<unknown> =>
  h.call("notifications.send", sendInput(over), as(svc));
const rejected = async (f: () => Promise<unknown>): Promise<string> => {
  try {
    await f();
  } catch (e) {
    return (e as { error?: { code?: string } }).error?.code ?? String(e);
  }
  return "none";
};

test("away with nothing given has no end and no delegate; get says since when and leaves out until", async () => {
  const h = harness();
  assert.deepEqual(await h.call("notifications.away.set", {}, me), {});
  assert.deepEqual(h.events.map((e) => [e.name, e.payload]), [["away.set", { person: alice.id, delegate: { kind: "none" } }]]);
  h.advance(5 * HOUR);
  assert.deepEqual(await h.call("notifications.away.get", {}, me), { away: true, since: NOW, delegate: { kind: "none" } });
  h.advance(400 * 24 * HOUR);
  assert.equal((await h.call("notifications.away.get", {}, me)).away, true, "it does not run out");
  assert.deepEqual(await h.call("notifications.away.who", {}, as(bob)), { people: [{ person: alice.id }] }, "a teammate sees the steady dot, with no time");
});

test("away still takes a time and a delegate, and setting it again keeps when it began", async () => {
  const h = harness();
  await h.call("notifications.away.set", {}, me);
  h.advance(2 * HOUR);
  await h.call("notifications.away.set", { until: NOW + 8 * HOUR, delegate: { kind: "person", id: bob.id } }, me);
  assert.deepEqual(await h.call("notifications.away.get", {}, me), {
    away: true,
    since: NOW,
    until: NOW + 8 * HOUR,
    delegate: { kind: "person", id: bob.id },
  });
  assert.equal(await rejected(() => h.call("notifications.away.set", { until: NOW }, me)), "validation.bad_input", "a time in the past is still refused");
});

test("while away with no end only calls interrupt, and I'm Back ends it", async () => {
  const h = harness();
  await h.call("notifications.away.set", {}, me);
  await send(h, { kind: "dm" });
  assert.equal((await h.call("notifications.list", {}, me)).notifications[0].level, "digest");
  await h.call("notifications.away.clear", {}, me);
  assert.deepEqual(await h.call("notifications.away.get", {}, me), { away: false });
});

// ---- notifications.act ----

async function approval(h: ReturnType<typeof harness>, kind = "approval.requested", subject = { type: "task", id: "tsk_ask1" }) {
  await send(h, { kind, data: { title: "Send the invoice" }, subject });
  return (await h.call("notifications.list", {}, me)).notifications.find((n: { subject?: { id: string } }) => n.subject?.id === subject.id).id as string;
}

test("Allow approves and Deny rejects the request the notification is about, as the person, and the notification is seen", async () => {
  const h = harness();
  const seen: unknown[] = [];
  h.callee("tasks.act", (i: unknown) => (seen.push(i), { task: {} }));
  h.callee("gate.holds.list", () => ({ holds: [] }));
  const id = await approval(h);
  assert.deepEqual(await h.call("notifications.act", { id, action: "allow", idempotencyKey: "k1" }, me), { done: true, action: "Allow" });
  assert.deepEqual(seen, [{ taskId: "tsk_ask1", action: "approve" }]);
  const row = (await h.call("notifications.list", {}, me)).notifications[0];
  assert.notEqual(row.seenAt, undefined);
  const id2 = await approval(h, "approval.requested", { type: "task", id: "tsk_ask2" });
  await h.call("notifications.act", { id: id2, action: "Deny", idempotencyKey: "k2" }, me);
  assert.deepEqual(seen[1], { taskId: "tsk_ask2", action: "reject" });
});

test("a button that needs words or a screen is refused and nothing is decided; a name the notification has not is refused", async () => {
  const h = harness();
  const seen: unknown[] = [];
  h.callee("tasks.act", (i: unknown) => (seen.push(i), { task: {} }));
  h.callee("gate.holds.list", () => ({ holds: [] }));
  const id = await approval(h, "answer.requested", { type: "task", id: "tsk_ask3" });
  assert.equal(await rejected(() => h.call("notifications.act", { id, action: "Answer", idempotencyKey: "k3" }, me)), "validation.precondition_failed");
  assert.equal(await rejected(() => h.call("notifications.act", { id, action: "Approve everything", idempotencyKey: "k4" }, me)), "validation.bad_input");
  assert.deepEqual(seen, [], "nothing was decided");
});

test("a notification that is another person's, or does not exist, is not found; an Allow on something that is not a task is refused", async () => {
  const h = harness();
  h.callee("tasks.act", () => ({ task: {} }));
  h.callee("gate.holds.list", () => ({ holds: [] }));
  const id = await approval(h);
  assert.equal(await rejected(() => h.call("notifications.act", { id, action: "Allow", idempotencyKey: "k5" }, as(bob))), "validation.not_found");
  assert.equal(await rejected(() => h.call("notifications.act", { id: "ntf_nope", action: "Allow", idempotencyKey: "k6" }, me)), "validation.not_found");
  const odd = await approval(h, "approval.requested", { type: "record", id: "rec_x" });
  assert.equal(await rejected(() => h.call("notifications.act", { id: odd, action: "Allow", idempotencyKey: "k7" }, me)), "validation.precondition_failed");
  });
