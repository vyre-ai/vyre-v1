// What the person read is what goes out: a draft that changed is read again, a send taken back can be sent again, and "Sent" waits for the provider.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import { maps } from "./live.ts";
import { createModel } from "./model.ts";

const text = (h: string): string => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function world(send: () => unknown) {
  const clock = createTestClock(), timers: Array<() => void> = [];
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const stored = { text: "Thirty days works for us.", stamp: "st_1", status: "queued" };
  const answers: Record<string, () => unknown> = {
    "inbox.list_by_contact": () => ({ rows: [{ id: "r1", contactId: "c1", displayName: "Dana Kim", address: "dana@example.test", draftReady: true, mailboxIds: ["mb1"], lastPreview: "Hello", lastMessageAt: 1 }] }),
    "calendar.list_events": () => ({ events: [] }),
    "mail.drafts.list": () => ({ drafts: [{ id: "msg_1", mailboxId: "mb1", subject: "Re: Seats" }] }),
    "mail.message.get": () => ({ message: { subject: "Re: Seats", status: stored.status, to: [{ address: "dana@example.test" }], cc: [{ address: "law@example.test" }] }, text: stored.text, stamp: stored.stamp }),
    "mail.send": send,
    "mail.send_cancel": () => ({ status: "draft" }),
  };
  const client = { call: async (cap: string, input: unknown): Promise<unknown> => { calls.push({ cap, input: input as Record<string, unknown> }); const a = answers[cap]; if (!a) return {}; return a(); } };
  const m = createModel({ data: createLiveProvider(client, maps, clock), onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => clock.now(), later: (fn) => void timers.push(fn) }, { view: "mail", start: [] });
  const sends = (): Record<string, unknown>[] => calls.filter((c) => c.cap === "mail.send").map((c) => c.input);
  const tick = async (): Promise<void> => { for (const f of timers.splice(0)) f(); await m.settle(); };
  const open = async (): Promise<void> => { await m.settle(); await m.press("topen", { id: "r1" }); };
  const send_ = async (): Promise<void> => { await m.press("send", { id: "r1" }); await m.settle(); };
  return { m, clock, stored, sends, tick, open, send: send_ };
}
const queued = (clock: () => number) => () => ({ messageId: "msg_1", status: "queued", holdUntil: clock() + 10000 });

test("who it goes to is shown with the draft, copies too", async () => {
  const w = world(() => ({ status: "sent" }));
  await w.open();
  assert.match(text(w.m.html()), /To dana@example\.test\. Copy to law@example\.test\./);
});

test("a draft changed since it was read is not sent: the new words are shown, and the next press carries the new mark", async () => {
  let refuse = true;
  const w = world(() => { if (refuse) throw Object.assign(new Error("This draft changed since you read it. Nothing was sent."), { code: "validation.precondition_failed", details: { reason: "draft_changed" } }); return { status: "sent" }; });
  await w.open();
  w.stored.text = "Ninety days."; w.stored.stamp = "st_2";
  await w.send();
  assert.match(text(w.m.html()), /This draft changed since you read it\. Nothing was sent\./);
  assert.match(text(w.m.html()), /Ninety days\./);
  assert.doesNotMatch(text(w.m.html()), /This did not send|Sent to/);
  refuse = false;
  await w.send();
  assert.equal(w.sends()[1]!["stamp"], "st_2");
  assert.equal(w.sends()[1]!["text"], "Ninety days.");
});

test("words the person typed stay when the draft changed under them", async () => {
  const w = world(() => { throw Object.assign(new Error("x"), { details: { reason: "draft_changed" } }); });
  await w.open();
  w.m.type("draft", "r1", "Sixty days.");
  w.stored.text = "Ninety days."; w.stored.stamp = "st_2";
  await w.send();
  assert.match(text(w.m.html()), /Sixty days\./);
});

test("Send, Undo, Send again is two sends with their own keys, and the second reads the draft as it is after Undo", async () => {
  let now = (): number => 0;
  const w = world(() => queued(now)());
  now = () => w.clock.now();
  await w.open();
  await w.send();
  w.stored.stamp = "st_back";
  await w.m.press("undo", { id: "r1" });
  await w.m.settle();
  await w.send();
  const [a, b] = w.sends();
  assert.ok(a && b);
  assert.notEqual(a["idempotencyKey"], b["idempotencyKey"]);
  assert.equal(b["stamp"], "st_back");
});

test("trying again after a failure, with the same words, reuses the key", async () => {
  const w = world(() => { throw new Error("down"); });
  await w.open();
  await w.send();
  await w.m.press("retry", { id: "r1" });
  await w.send();
  const [a, b] = w.sends();
  assert.equal(a!["idempotencyKey"], b!["idempotencyKey"]);
});

test("a queued message says Sending until the provider has taken it, and Sent after", async () => {
  let now = (): number => 0;
  const w = world(() => queued(now)());
  now = () => w.clock.now();
  await w.open();
  await w.send();
  w.clock.advance(20000);
  await w.tick();
  assert.match(text(w.m.html()), /Sending to Dana Kim/);
  assert.doesNotMatch(text(w.m.html()), /Sent to Dana/);
  w.stored.status = "sent";
  await w.tick();
  assert.match(text(w.m.html()), /Sent to Dana Kim/);
});

test("a queued message the provider refused says it did not send", async () => {
  let now = (): number => 0;
  const w = world(() => queued(now)());
  now = () => w.clock.now();
  await w.open();
  await w.send();
  w.stored.status = "failed";
  w.clock.advance(20000);
  await w.tick();
  assert.match(text(w.m.html()), /This did not send/);
});
