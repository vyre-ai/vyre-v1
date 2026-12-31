// Every letter can be seen in Mail, not only one with a drafted reply: it is listed, unread ones stand out, and it opens and counts as read.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import { maps } from "./live.ts";
import { createModel } from "./model.ts";

const text = (h: string): string => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const row = (id: string, name: string, preview: string, unread: number) => ({ id, contactId: "c_" + id, displayName: name, address: id + "@example.test", lastPreview: preview, lastMessageAt: 1, unreadCount: unread, mailboxIds: ["mb1"] });

async function world(o: { older?: boolean; refuseThread?: boolean; refuseOlder?: boolean; id?: string } = {}) {
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const call = async (cap: string, i: unknown): Promise<unknown> => {
    const input = i as Record<string, unknown>;
    calls.push({ cap, input });
    if (cap === "inbox.list_by_contact") {
      if (input["channel"] !== "email") return { rows: [] };
      if (input["cursor"] && o.refuseOlder) throw new Error("no");
      if (input["cursor"]) return { rows: [row("r9", "Old Sender", "Letter from last spring", 0)] };
      return { rows: [row("r1", "Lena Florist", "Invoice 77 is overdue", 2), row("r2", "Sam Baker", "Thanks, all good", 0)], ...(o.older ? { next: "p2" } : {}) };
    }
    if (cap === "mail.thread.get") {
      return { threadId: "t9", subject: "Lease renewal", messages: [
        { id: "eml_6", at: 1, direction: "out", from: { address: "me@example.test", name: "Me" }, body: "Can we renew for a year?", attachments: [] },
        { id: "eml_7", at: 5, direction: "in", from: { address: "pat@example.test", name: "Pat Landlord" }, body: "The lease ends in May.", attachments: [{ name: "lease.pdf" }] }] };
    }
    if (cap === "inbox.threads") {
      if (o.refuseThread) throw new Error("no");
      return { threads: [{ threadId: "t1", subject: "Invoice 77", messages: [{ unread: true, message: { id: "eml_1", at: 5, direction: "in", from: { address: "lena@example.test", name: "Lena Florist" }, body: "Please pay invoice 77 <script>x</script> this week.", attachments: [{ name: "invoice-77.pdf" }] } }] }] };
    }
    if (cap === "mail.message.get") {
      if (input["messageId"] !== "eml_7") throw new Error("no");
      return { message: { id: "eml_7", subject: "Lease renewal", from: { address: "pat@example.test", name: "Pat Landlord" }, direction: "in", sentAt: 5, threadId: "t9" }, text: "The lease ends in May.", attachments: [{ name: "lease.pdf" }] };
    }
    if (cap === "calendar.list_events") return { events: [] };
    return {};
  };
  const clock = createTestClock();
  const m = createModel({ data: createLiveProvider({ call }, maps, clock), onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, now: () => clock.now(), later: () => undefined }, { view: "mail", start: [], ...(o.id ? { id: o.id } : {}) });
  await m.settle();
  const press = async (a: string, d: Record<string, string> = {}): Promise<void> => { await m.press(a, d); await m.settle(); };
  return { m, calls, press, seen: () => text(m.html()) };
}

test("a letter with no drafted reply is listed under All mail, and the head line says how many are not read", async () => {
  const w = await world();
  assert.match(w.seen(), /All mail/);
  assert.match(w.seen(), /Lena Florist/);
  assert.match(w.seen(), /Invoice 77 is overdue/);
  assert.match(w.seen(), /Sam Baker/);
  assert.match(w.seen(), /1 not read/);
  assert.match(w.m.html(), /class="nr lt unread"[^]*Lena Florist/);
});

test("pressing a letter shows its words and files, and marks it read", async () => {
  const w = await world();
  await w.press("lopen", { id: "r1" });
  assert.match(w.seen(), /Please pay invoice 77/);
  assert.match(w.seen(), /invoice-77\.pdf/);
  assert.ok(!w.m.html().includes("<script>"), "a letter is only text");
  assert.deepEqual(w.calls.filter((c) => c.cap === "inbox.mark_read").map((c) => c.input), [{ conversationId: "r1" }]);
  assert.doesNotMatch(w.seen(), /not read/);
});

test("a letter that cannot be opened says so and stays not read", async () => {
  const w = await world({ refuseThread: true });
  await w.press("lopen", { id: "r1" });
  assert.match(w.seen(), /could not be opened/);
  assert.equal(w.calls.filter((c) => c.cap === "inbox.mark_read").length, 0);
});

test("older letters come in on a press", async () => {
  const w = await world({ older: true });
  assert.doesNotMatch(w.seen(), /Old Sender/);
  await w.press("older");
  assert.match(w.seen(), /Old Sender/);
  assert.doesNotMatch(w.seen(), /Show older mail/);
});

test("when older letters cannot be loaded it says so, and the press stays", async () => {
  const w = await world({ older: true, refuseOlder: true });
  await w.press("older");
  assert.match(w.seen(), /Older mail could not be loaded/);
  assert.match(w.seen(), /Show older mail/);
});

test("a letter opened from search is shown at the top, with its words and files", async () => {
  const w = await world({ id: "eml_7" });
  assert.match(w.seen(), /Lease renewal/);
  assert.match(w.seen(), /Pat Landlord/);
  assert.match(w.seen(), /The lease ends in May/);
  assert.match(w.seen(), /lease\.pdf/);
});

test("a letter from search that cannot be opened says so", async () => {
  const w = await world({ id: "eml_8" });
  assert.match(w.seen(), /That letter could not be opened/);
});

test("the window's path is given the subject of the open letter", async () => {
  const w = await world();
  await w.press("lopen", { id: "r1" });
  assert.equal(w.m.state.lopen, "r1");
  assert.equal(w.m.subjectOf("r1"), "Invoice 77 is overdue");
  assert.equal(w.m.subjectOf("gone"), "");
});

test("a letter opened by its address shows the whole thread, oldest first", async () => {
  const w = await world({ id: "eml_7" });
  const seen = w.seen();
  assert.match(seen, /Can we renew for a year\?.*The lease ends in May/s);
  assert.deepEqual(w.calls.find((c) => c.cap === "mail.thread.get")?.input, { threadId: "t9" });
});

test("an old conversation address shows that conversation", async () => {
  const w = await world({ id: "cnv_3" });
  assert.match(w.seen(), /Invoice 77.*Please pay invoice 77/s);
  assert.deepEqual(w.calls.find((c) => c.cap === "inbox.threads")?.input, { conversationId: "cnv_3" });
});
