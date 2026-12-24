// A plan to do something later is asked about as the thing itself (design part 6): the card says what will be done, to whom, with which words and when, never only "schedule an action".
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";

const AT = Date.UTC(2027, 0, 8, 9, 0);

/** What these tests read of the card's data. */
interface Held {
  cap?: string;
  input?: unknown;
  holdId?: string;
  later?: unknown;
  outward?: { body?: string; schedule?: unknown };
}

async function park(input: Record<string, unknown>, id: string): Promise<{ title: string; summary: string; data: Held; h: ReturnType<typeof harness> }> {
  const h = harness();
  h.callee("access.principals.get", (i) => {
    const who = (i as { principal: { id: string } }).principal.id;
    return { principal: { name: who === "agt_bot" ? "Intake" : "Noah Berg" } };
  });
  await h.call("gate.park", parkInput({ decisionId: id, capName: "scheduler.schedule", input, act: "approve" }), as(bot));
  const t = h.callsTo("tasks.create")[0]!.input as { title: string; summary: string; blocks: Array<{ data: Held }> };
  return { title: t.title, summary: t.summary, data: t.blocks[0]!.data, h };
}

const message = { owner: "agt_bot", cap: "chat.message_person", input: { to: "usr_bob", body: "The invoice is ready." }, when: { at: AT } };

test("a later message is asked about as that message, with its time", async () => {
  const t = await park(message, "d_later");
  assert.match(t.title, /^Intake wants to message Noah Berg, later \(Fri 8 Jan 2027, 09:00 UTC\)$/);
  assert.equal(t.data.cap, "chat.message_person");
  assert.deepEqual(t.data.input, message.input);
  assert.equal(t.data.outward!.body, "The invoice is ready.");
  assert.deepEqual(t.data.outward!.schedule, { kind: "at", at: AT });
  assert.deepEqual(t.data.later, { at: AT });
  assert.equal(t.data.holdId, undefined, "its words cannot be edited through the card");
});

test("a repeating plan says it repeats, and what is run is still the exact call that was held", async () => {
  const input = { ...message, when: { cron: "0 9 * * 1", tz: "Asia/Karachi" } };
  const t = await park(input, "d_cron");
  assert.match(t.title, /, every Monday at 9 am Pakistan Time$/);
  assert.deepEqual(t.data.later, { cron: "0 9 * * 1", tz: "Asia/Karachi" });
  const row = t.h.db.all("SELECT cap_name AS cap, input FROM gate_holds")[0] as { cap: string; input: string };
  assert.equal(row.cap, "scheduler.schedule");
  assert.deepEqual(JSON.parse(row.input), input);
});

test("a long title is cut before the time, never instead of it", async () => {
  const t = await park({ ...message, cap: "tasks.create", input: { title: "x".repeat(300) } }, "d_long");
  assert.ok(t.title.length <= 120, t.title);
  assert.match(t.title, /, later \(Fri 8 Jan 2027, 09:00 UTC\)$/);
});

test("a schedule of another kind is left as it is", async () => {
  const t = await park({ ...message, kind: "routine" }, "d_kind");
  assert.equal(t.data.cap, "scheduler.schedule");
  assert.equal(t.data.later, undefined);
});
