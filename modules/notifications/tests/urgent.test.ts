// Urgent (L58): five cases found by code, never a flag a caller sets. While away only urgent things (and calls) interrupt; the list can ask for them; the lock screen reads only those.
// The facts a case reads come from code: the hold's own expiry (set by the fanout from the task), who a message came from (the stored message), the name code set for the sender. Nothing a caller types in a title, a body or its own data stands in for them.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { consumers } from "../impl.ts";
import { HOUR, NOW, alice, as, bob, bot, sendInput, svc } from "../fixtures/seed.ts";
import { urgentCase } from "../handlers/urgent.ts";
import type { UrgentFacts } from "../handlers/urgent.ts";

const me = as(alice);
const system = as(svc);
const send = (h: ReturnType<typeof harness>, over: Record<string, unknown>, who = system) =>
  h.call("notifications.send", sendInput(over), who);
const urgentList = async (h: ReturnType<typeof harness>) =>
  (await h.call("notifications.list", { urgent: true }, me)).notifications as Array<{ kind: string; urgent?: boolean }>;

const base: UrgentFacts = { kind: "dm", fromSystem: true, callerKind: "service", data: {}, costsBy: undefined, fromId: undefined, now: NOW, awayUntil: undefined, words: [] };
const why = (o: Partial<UrgentFacts>) => urgentCase({ ...base, ...o });

test("the five cases, each from what code can see", () => {
  assert.equal(why({ kind: "approval.requested", costsBy: NOW + 2 * HOUR }), "cost_of_waiting");
  assert.equal(why({ kind: "approval.requested", costsBy: NOW + 9 * HOUR }), undefined, "a deadline after the person is likely back is not urgent");
  assert.equal(why({ kind: "approval.requested", costsBy: NOW + 9 * HOUR, awayUntil: NOW + 12 * HOUR }), "cost_of_waiting", "the end of the Away is when they are back");
  assert.equal(why({ kind: "incident.owned" }), "broken");
  assert.equal(why({ kind: "health.degraded", data: { state: "down" } }), "broken");
  assert.equal(why({ kind: "health.degraded", data: { state: "slow" } }), undefined);
  assert.equal(why({ kind: "run.failed", data: { failures: 3 } }), "broken");
  assert.equal(why({ kind: "run.failed", data: { failures: 1 } }), undefined);
  assert.equal(why({ kind: "vault.key_expiring" }), "security");
  assert.equal(why({ kind: "vault.key_expiring", fromSystem: false, callerKind: "agent" }), undefined, "only the host files it");
  assert.equal(why({ kind: "vault.key_expiring", fromSystem: false, callerKind: "person" }), undefined);
  assert.equal(why({ kind: "vault.rotation_due", data: { dueAt: NOW + 3 * HOUR } }), undefined, "a reminder to rotate is not the same as a key about to expire");
  assert.equal(why({ kind: "mention", fromSystem: false, callerKind: "person" }), "person_reached_you");
  assert.equal(why({ kind: "mention", fromId: "usr_bob" }), "person_reached_you");
  assert.equal(why({ kind: "dm", data: { from: "Dana at Tidewater" }, words: ["tidewater"] }), "your_word");
});

test("an agent's mention is not urgent, and a caller cannot make its own notice urgent with a flag, a deadline, a claimed kind or a word in a title", () => {
  assert.equal(why({ kind: "mention", fromSystem: false, callerKind: "agent" }), undefined);
  assert.equal(why({ kind: "mention", fromId: "agt_bot", data: { agentId: "agt_bot" } }), undefined);
  assert.equal(why({ kind: "mention", data: { fromKind: "person" } }), undefined, "a claim about its own kind is not a fact");
  assert.equal(why({ kind: "dm", fromSystem: false, callerKind: "agent", data: { urgent: true } }), undefined);
  assert.equal(why({ kind: "approval.requested", fromSystem: false, callerKind: "agent", costsBy: NOW + HOUR }), undefined);
  assert.equal(why({ kind: "approval.requested", data: { costsBy: NOW + HOUR } }), undefined, "a deadline in the words of a call is not the hold's expiry");
  assert.equal(why({ kind: "incident.owned", fromSystem: false, callerKind: "agent" }), undefined);
  assert.equal(why({ kind: "item.shared", fromSystem: false, callerKind: "agent", data: { from: "An agent", title: "Tidewater" }, words: ["tidewater"] }), undefined);
  assert.equal(why({ kind: "task.assigned", data: { from: "Mia", title: "Tidewater", body: "Tidewater" }, words: ["tidewater"] }), undefined, "only the name code set for the sender is read, not a title or a body");
});

test("a filed notification carries urgent only when code found a case; the flag a sender puts in its data does nothing", async () => {
  const h = harness();
  await send(h, { kind: "incident.owned", data: { title: "Billing is down" } });
  await send(h, { kind: "dm", data: { from: "Bob", urgent: true } });
  const urgent = await urgentList(h);
  assert.deepEqual(urgent.map((n) => [n.kind, n.urgent]), [["incident.owned", true]]);
  const all = (await h.call("notifications.list", {}, me)).notifications as Array<{ kind: string; urgent?: boolean }>;
  assert.equal(all.find((n) => n.kind === "dm")!.urgent, undefined);
});

test("an agent that sends a mention or a message is never urgent, a person's mention is", async () => {
  const h = harness();
  await send(h, { kind: "mention", data: { where: "#intake" } }, as(bot));
  assert.deepEqual(await urgentList(h), []);
  await send(h, { kind: "mention", data: { where: "#intake" } }, as(bob));
  assert.deepEqual((await urgentList(h)).map((n) => n.kind), ["mention"]);
});

test("from the system a mention is urgent when the stored message was a person's, and not when it was an agent's or the sender only says so", async () => {
  const h = harness();
  await send(h, { kind: "mention", collapseKey: "m1", data: { from: "Bob", fromId: "usr_bob", where: "#a" } });
  await send(h, { kind: "mention", collapseKey: "m2", data: { from: "Bot", agentId: "agt_bot", fromId: "agt_bot", where: "#b" } });
  await send(h, { kind: "mention", collapseKey: "m3", data: { from: "Someone", fromKind: "person", where: "#c" } });
  assert.deepEqual((await urgentList(h)).length, 1);
});

test("an ask is urgent from the hold's own expiry, or the expiry of a task a person made, and from nothing an agent typed", async () => {
  const h = harness();
  const made: Record<string, string> = { tsk_person: bob.id, tsk_person_late: bob.id, tsk_agent: bot.id, tsk_gate: "svc_gate", tsk_gate_late: "svc_gate" };
  h.callee("tasks.get", (i: { taskId: string }) => ({ task: { createdBy: made[i.taskId], state: "open" } }));
  h.callee("gate.holds.list", () => ({
    holds: [
      { taskId: "tsk_gate", act: "send", capName: "mail.send", expiresAt: NOW + 2 * HOUR },
      { taskId: "tsk_gate_late", act: "send", capName: "mail.send", expiresAt: NOW + 30 * HOUR },
    ],
  }));
  const fan = consumers["notifications.fanout"];
  const ask = (taskId: string, expiresAt: number | undefined, kind = "approve") =>
    fan.run(h.ctxFor(null, system), {
      name: "task.requested",
      payload: { taskId, kind, title: "Wire", assigned: { kind: "person", id: alice.id }, ...(expiresAt === undefined ? {} : { expiresAt }) },
      actor: bob.id,
      id: `evt_${taskId}`,
    });
  await ask("tsk_person", NOW + 2 * HOUR); // a person made it and it runs out soon
  await ask("tsk_person_late", NOW + 30 * HOUR);
  await ask("tsk_agent", NOW + HOUR, "answer"); // an agent made it, with an expiry an hour away: it says nothing true
  await ask("tsk_agent_unblock", NOW + HOUR, "unblock");
  await ask("tsk_gate", NOW + 40 * HOUR); // a held call: the hold's own expiry counts, not the task's
  await ask("tsk_gate_late", NOW + HOUR); // the task says an hour, the hold says 30: the hold wins
  await send(h, { kind: "approval.requested", subject: { type: "task", id: "tsk_claim" }, data: { costsBy: NOW + HOUR } });
  const list = (await h.call("notifications.list", { urgent: true }, me)).notifications as Array<{ subject?: { id: string } }>;
  assert.deepEqual(list.map((n) => n.subject?.id).sort(), ["tsk_gate", "tsk_person"]);
});

test("an agent that puts a person's urgent word in a title does not interrupt; a sender whose name carries it does", async () => {
  const h = harness();
  await h.call("notifications.urgent_words.set", { words: ["Tidewater"] }, me);
  await h.call("notifications.away.set", {}, me);
  const byTitle = await send(h, { kind: "item.shared", title: "Tidewater contract", data: { title: "Tidewater contract" } }, as(bot));
  assert.notEqual(byTitle.outcome, "interrupt");
  const byName = await send(h, { kind: "dm", data: { from: "Dana, Tidewater Partners", fromId: "usr_dana" } });
  assert.equal(byName.outcome, "interrupt");
});

test("while away only urgent things interrupt; the rest wait; coming back does not change what was filed", async () => {
  const h = harness();
  await h.call("notifications.away.set", {}, me);
  const calm = await send(h, { kind: "dm", data: { from: "Bob" } });
  assert.equal(calm.outcome, "digest");
  const loud = await send(h, { kind: "incident.owned", data: { title: "Billing is down" } });
  assert.equal(loud.outcome, "interrupt");
  await h.call("notifications.away.clear", {}, me);
  assert.deepEqual((await urgentList(h)).map((n) => n.kind), ["incident.owned"]);
});

test("the words a person says are urgent: a sender named by one reaches them; their own list, no one else's", async () => {
  const h = harness();
  assert.deepEqual(await h.call("notifications.urgent_words.get", {}, me), { words: [] });
  assert.deepEqual(await h.call("notifications.urgent_words.set", { words: [" Tidewater ", "tidewater", "Acme"] }, me), { words: ["tidewater", "acme"] });
  await send(h, { kind: "dm", data: { from: "Dana, Tidewater Partners" } });
  await send(h, { kind: "dm", data: { from: "Someone else" } });
  assert.deepEqual((await urgentList(h)).length, 1);
  assert.deepEqual(await h.call("notifications.urgent_words.get", {}, as(bob)), { words: [] });
  await assert.rejects(h.call("notifications.urgent_words.set", { words: ["x"] }, me), /./, "one letter is not a word");
});

test("a repeat of an urgent notification stays urgent, and the lock screen's list is only the unseen urgent ones", async () => {
  const h = harness();
  const a = await send(h, { kind: "incident.owned", data: { title: "Down" }, collapseKey: "k" });
  await send(h, { kind: "incident.owned", data: { title: "Still down" }, collapseKey: "k" });
  const list = (await h.call("notifications.list", { urgent: true, unseenOnly: true }, me)).notifications as Array<{ id: string; count: number }>;
  assert.deepEqual(list.map((n) => [n.id, n.count]), [[a.notificationId, 2]]);
  await h.call("notifications.mark_seen", { notificationIds: [a.notificationId] }, me);
  assert.deepEqual((await h.call("notifications.list", { urgent: true, unseenOnly: true }, me)).notifications, []);
});
