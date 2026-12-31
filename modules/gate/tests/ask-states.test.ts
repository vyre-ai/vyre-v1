// The states of an ask (team/v1/think/asks.md, "How asks add up, group and leave"): which may show as one card, how one ends, and a changed message taking the place of the one that waits.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";
import { SET_ASIDE } from "../../../lib/set-aside.ts";
import { dropHold } from "../handlers/approve.ts";
import { findHold, holdOut } from "../projections.ts";

const svc = { id: "svc_host", kind: "service" as const };
const mail = (to: string, subject: string, body: string) => ({ to: [to], subject, body });
const park = (h: ReturnType<typeof harness>, n: number, input: unknown, over: Record<string, unknown> = {}) =>
  h.call("gate.park", parkInput({ input, payloadHash: `ph_${n}`, decisionId: `dec_${n}`, threadId: "thr_1", ...over }), as(bot)) as Promise<{ holdId: string; taskId: string }>;
const shown = (h: ReturnType<typeof harness>, id: string) => holdOut(findHold(h.db, id)!) as { group?: string; ended?: string; endedWhy?: string };

test("messages of one agent in one chat may show as one card; another chat does not join them", async () => {
  const h = harness();
  const a = await park(h, 1, mail("pat@acme.test", "Retainer", "Dear Pat."));
  const b = await park(h, 2, mail("sam@acme.test", "Retainer", "Dear Sam."));
  const c = await park(h, 3, mail("kim@acme.test", "Retainer", "Dear Kim."), { threadId: "thr_2" });
  assert.ok(shown(h, a.holdId).group);
  assert.equal(shown(h, a.holdId).group, shown(h, b.holdId).group);
  assert.notEqual(shown(h, a.holdId).group, shown(h, c.holdId).group);
});

test("only requests that look alike on a folded line share a card", async () => {
  const h = harness();
  const a = await park(h, 1, mail("pat@acme.test", "Retainer", "Dear Pat."));
  const held = findHold(h.db, a.holdId)!;
  const word = (over: object) => (holdOut({ ...held, ...over }) as { group?: string }).group;
  const plain = word({});
  assert.ok(plain);
  const alone = {
    "only its person decides": { rule: { ...held.rule, personOnly: true } },
    "carries closed words": { rule: { ...held.rule, closedWords: true } },
    "is an automation step": { step: { automationId: "aut_1", nodeId: "n1", defHash: "d" } },
    "is asked of the person": { askedBy: { kind: "agent", id: "agt_1" } },
    "is not a message": { act: "delete" },
    "is a person own request": { principal: { kind: "person", id: "usr_1" } },
    "has no chat": { threadId: undefined },
    "is already answered": { state: "approved" },
  };
  for (const [why, over] of Object.entries(alone)) assert.equal(word(over), undefined, why);
  const apart = {
    "another agent": { principal: { kind: "agent", id: "agt_other" } },
    "for another person": { actingFor: "usr_other" },
    "through another tool": { capName: "sms.send" },
    "another approver": { approver: { kind: "person", id: "usr_other" } },
    "asked after outside words": { rule: { ...held.rule, outside: true } },
  };
  for (const [why, over] of Object.entries(apart)) assert.notEqual(word(over), plain, why);
});

test("an ask that left by itself says why and counts as neither yes nor no", async () => {
  const h = harness();
  const a = await park(h, 1, mail("pat@acme.test", "Retainer", "Dear Pat."));
  await dropHold(h.ctxFor(null, svc), findHold(h.db, a.holdId)!, "Not sent, you sent it yourself");
  assert.deepEqual([shown(h, a.holdId).ended, shown(h, a.holdId).endedWhy, shown(h, a.holdId).group], ["not_needed", "Not sent, you sent it yourself", undefined]);
});

test("the same message asked again with new words takes the place of the one that waits; another subject does not", async () => {
  const h = harness();
  h.callee("tasks.held_revise", () => ({}));
  h.callee("tasks.get", () => ({ task: {} }));
  const a = await park(h, 1, mail("pat@acme.test", "Retainer", "Dear Pat."));
  const again = await park(h, 2, mail("pat@acme.test", "Retainer", "Dear Pat, the fee is due."));
  const other = await park(h, 3, mail("pat@acme.test", "Lunch", "Friday?"));
  assert.equal(again.holdId, a.holdId);
  assert.notEqual(other.holdId, a.holdId);
  assert.equal((findHold(h.db, a.holdId)!.input as { body: string }).body, "Dear Pat, the fee is due.");
  assert.equal(findHold(h.db, a.holdId)!.payloadHash, "ph_2");
});

test("new words for a request that was set aside come as a new card", async () => {
  const h = harness();
  h.callee("tasks.held_revise", () => ({}));
  h.callee("tasks.get", () => ({ task: { snoozedUntil: SET_ASIDE } }));
  const a = await park(h, 1, mail("pat@acme.test", "Retainer", "Dear Pat."));
  const again = await park(h, 2, mail("pat@acme.test", "Retainer", "Dear Pat, the fee is due."));
  assert.notEqual(again.holdId, a.holdId);
  assert.equal((findHold(h.db, a.holdId)!.input as { body: string }).body, "Dear Pat.");
});

test("a changed copy list or attachment is a request of its own, never new words on the card that waits", async () => {
  const base = mail("pat@acme.test", "Retainer", "Dear Pat.");
  for (const changed of [{ cc: ["boss@acme.test"] }, { bcc: ["x@evil.test"] }, { attachments: ["payroll.xlsx"] }, { sendAt: "2030-01-01T09:00:00Z" }]) {
    const h = harness();
    h.callee("tasks.held_revise", () => ({}));
    h.callee("tasks.get", () => ({ task: {} }));
    const a = await park(h, 1, base);
    const again = await park(h, 2, { ...base, ...changed });
    assert.notEqual(again.holdId, a.holdId, JSON.stringify(changed));
    assert.equal(findHold(h.db, a.holdId)!.payloadHash, "ph_1");
  }
});

test("a request made after the agent read outside text is marked so, and never shares a card with one made before", async () => {
  const h = harness();
  const before = await park(h, 1, mail("pat@acme.test", "Retainer", "Dear Pat."));
  h.db.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, ?, ?)", "thr_1", "mail", 1);
  const after = await park(h, 2, mail("sam@acme.test", "Retainer", "Dear Sam."));
  assert.equal(findHold(h.db, before.holdId)!.rule.outside, undefined);
  assert.equal(findHold(h.db, after.holdId)!.rule.outside, true);
  assert.notEqual(shown(h, before.holdId).group, shown(h, after.holdId).group);
});
