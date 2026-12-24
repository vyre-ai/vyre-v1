// What a plan's card says about when: how often a repeat runs and in which zone, both times when the letter carries its own, and the year when it is far off.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../modules/gate/fixtures/db.ts";
import { as, bot, parkInput } from "../modules/gate/fixtures/seed.ts";
import { holdView } from "../ui/src/v2/room/hold.ts";

const AT = Date.UTC(2027, 0, 8, 9, 0);
const LATER = Date.UTC(2027, 1, 7, 9, 0);
const msg = { owner: "agt_bot", cap: "chat.message_person", input: { to: "usr_bob", body: "The invoice is ready." }, when: { at: AT } };
const mail = { ...msg, cap: "mail.send", input: { mailboxId: "mbx_1", to: [{ address: "client@example.com" }], subject: "Terms", text: "Hello", sendAt: LATER } };
const weekly = { cron: "0 9 * * 1", tz: "Asia/Karachi" };

async function card(input: Record<string, unknown>, id: string): Promise<{ title: string; when: string }> {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { name: "Intake" } }));
  await h.call("gate.park", parkInput({ decisionId: id, capName: "scheduler.schedule", input, act: "approve" }), as(bot));
  const t = h.callsTo("tasks.create")[0]!.input as { title: string; summary: string; blocks: { type: string; data: unknown }[] };
  const view = holdView(t, { agent: "Intake", nameOf: () => "Noah Berg", yours: (at) => new Date(at).toISOString().slice(0, 10), now: () => Date.UTC(2026, 11, 24) });
  return { title: t.title, when: view.when ?? "" };
}

test("a repeat says how often and in which time zone", async () => {
  const w = await card({ ...msg, when: weekly }, "d_week");
  const m = await card({ ...msg, when: { cron: "* * * * *", tz: "UTC" } }, "d_minute");
  assert.match(w.title, /every Monday at 9/);
  assert.match(w.when, /every Monday at 9.*(Pakistan|Karachi)/);
  assert.match(m.when, /every minute.*UTC/i);
  assert.notEqual(w.title, m.title);
});

test("a pattern with no words is shown as it is", async () => {
  const t = await card({ ...msg, when: { cron: "7 3,4 2 * 1", tz: "UTC" } }, "d_odd");
  assert.match(t.when, /7 3,4 2 \* 1/);
});

test("a letter with its own send time shows both times", async () => {
  const once = await card(mail, "d_two");
  assert.match(once.when, /2027-01-08.*2027-02-07/);
  const rep = await card({ ...mail, when: weekly }, "d_two_cron");
  assert.match(rep.when, /every Monday.*2027-02-07/);
});

test("a step that sends nothing still says when", async () => {
  const t = await card({ ...msg, cap: "files.delete", input: { fileId: "fil_1" } }, "d_del");
  assert.match(t.when, /2027-01-08/);
});

test("a date far off says its year", async () => {
  const t = await card({ ...msg, when: { at: Date.UTC(2029, 0, 7, 9, 0) } }, "d_far");
  assert.match(t.title, /7 Jan 2029/);
});
