// What a person sees of a conversation that holds mail or texts they may not open: the words, the time and the unread count of the newest they may, and nothing of the rest (checker, 27 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { counts, linkMessage, listByContact, listByThread, thread, threadConversation, threads } from "../handlers/index.ts";
import { scrubMatchCards } from "../cards.ts";
import { codeOf } from "../projections.ts";
import { contractErrors, harness, HOUR, LEE, link, NOW } from "../fixtures/harness.ts";

const box = (id: string) => ({ id, kind: "shared" as const, address: id + "@vyre.test", title: id, provider: "google" as const, privacy: "space" as const, state: "syncing" as const });
const CLOSED = "ZEBRA";

async function world(opts: { closed?: string } = {}) {
  const h = harness({ contacts: [{ ...LEE, phones: ["+14155550111"] }], mailboxes: [box("mbx_open01"), box("mbx_shut01")], numbers: [{ id: "num_shut", e164: "+14155550123", state: "active", capabilities: ["sms"] }] });
  for (const [id, subject] of [["eml_a", "Open question"], ["eml_b", CLOSED + " secret subject"]] as const)
    h.mail.set(id, { id, threadId: "thr_" + id, subject, from: "pat@acme.test", to: ["us@vyre.test"] });
  const c = (await linkMessage(h.ctx, link({ address: "pat@acme.test", id: "eml_a", mailboxId: "mbx_open01", at: NOW + HOUR, preview: "open words" }))).conversationId;
  if (opts.closed !== "text")
    await linkMessage(h.ctx, link({ address: "pat@acme.test", id: "eml_b", mailboxId: "mbx_shut01", at: NOW + 2 * HOUR, preview: CLOSED + " newest words" }));
  return { h, c };
}
// the host makes a new context for every call, and what a call may open is remembered on it only
const rowOf = async (h: Awaited<ReturnType<typeof world>>["h"]) => (await listByContact({ ...h.ctx }, {})).rows[0];

test("a mailbox closed after the mail takes the words, the time and the unread count away", async () => {
  const { h } = await world();
  const before = await rowOf(h);
  assert.equal(before?.lastPreview, CLOSED + " newest words");
  assert.equal(before?.unreadCount, 2);
  h.denied.add("mailbox:mbx_shut01");
  const after = await rowOf(h);
  assert.equal(after?.lastPreview, "open words");
  assert.equal(after?.lastMessageAt, NOW + HOUR);
  assert.equal(after?.unreadCount, 1);
});

test("search finds nothing in closed mail, by contact or by thread", async () => {
  const { h } = await world();
  h.denied.add("mailbox:mbx_shut01");
  assert.equal((await listByContact(h.ctx, { query: CLOSED })).rows.length, 0);
  assert.equal((await listByThread(h.ctx, { query: CLOSED })).threads.length, 0);
});

test("no answer about the conversation carries closed words or the closed subject", async () => {
  const { h, c } = await world();
  h.denied.add("mailbox:mbx_shut01");
  const answers = [
    await thread(h.ctx, { conversationId: c }),
    await threads(h.ctx, { conversationId: c }),
    await listByThread(h.ctx, {}),
    await listByContact(h.ctx, {}),
    await threadConversation(h.ctx, { threadId: "thr_eml_b" }),
    await listByContact(h.ctx, { mailboxId: "mbx_shut01" }),
  ];
  for (const a of answers) assert.ok(!JSON.stringify(a).includes(CLOSED), JSON.stringify(a));
  assert.equal(answers[5] && (answers[5] as { rows: unknown[] }).rows.length, 0);
  assert.equal((await counts(h.ctx)).byInbox.some((b) => b.id === "mbx_shut01"), false);
});

test("a text on a number closed to the person is left out the same way", async () => {
  const { h, c } = await world({ closed: "text" });
  await linkMessage(h.ctx, link({ channel: "sms", address: "+14155550111", id: "sms_1", numberId: "num_shut", at: NOW + 3 * HOUR, preview: CLOSED }));
  h.denied.add("number:num_shut");
  assert.ok(!JSON.stringify(await listByContact(h.ctx, {})).includes(CLOSED));
  assert.ok(!JSON.stringify(await thread(h.ctx, { conversationId: c })).includes(CLOSED));
});

test("erasing a person still finds closed mail: ids and dates, never words", async () => {
  const { h, c } = await world();
  h.denied.add("mailbox:mbx_shut01");
  const asker = { ...h.ctx, callerModule: "governance", depth: 1 };
  assert.deepEqual((await thread({ ...h.ctx }, { conversationId: c, idsOnly: true })).items.map((i) => i.id), ["eml_a"], "only erasing may ask");
  const got = await thread(asker, { conversationId: c, idsOnly: true });
  assert.deepEqual(got.items.map((i) => i.id), ["eml_a", "eml_b"]);
  assert.ok(!JSON.stringify(got).includes(CLOSED));
  assert.deepEqual(contractErrors("inbox.thread", "out", got), []);
  assert.deepEqual(contractErrors("inbox.thread", "in", { conversationId: c, idsOnly: true }), []);
});

test("the card that asks to match a sender carries no words of their mail", async () => {
  const h = harness({ contacts: [{ ...LEE, emails: ["other@acme.test"], domain: "acme.test" }], mailboxes: [box("mbx_open01")] });
  h.mail.set("eml_c", { id: "eml_c", threadId: "thr_c", subject: "Hi", from: "new@acme.test", to: ["us@vyre.test"] });
  await linkMessage(h.ctx, link({ address: "new@acme.test", id: "eml_c", mailboxId: "mbx_open01", preview: CLOSED }));
  const made = h.called.filter((x) => x.cap === "tasks.create");
  assert.equal(made.length, 1);
  assert.ok(!JSON.stringify(made).includes(CLOSED));
});

test("an old match card loses the words once, and only once", async () => {
  const h = harness({ contacts: [{ ...LEE, emails: ["other@acme.test"], domain: "acme.test" }], mailboxes: [box("mbx_open01")] });
  await linkMessage(h.ctx, link({ address: "new@acme.test", id: "eml_d", mailboxId: "mbx_open01", preview: CLOSED }));
  await scrubMatchCards(h.ctx);
  await scrubMatchCards(h.ctx);
  const edits = h.called.filter((x) => x.cap === "tasks.update");
  assert.equal(edits.length, 1);
  assert.equal(edits[0]?.input.summary, "new@acme.test");
});

test("the same mail in two mailboxes opens for somebody who may view either one", async () => {
  const { h, c } = await world();
  await linkMessage(h.ctx, link({ address: "pat@acme.test", id: "eml_b", mailboxId: "mbx_open01", at: NOW + 2 * HOUR }));
  h.denied.add("mailbox:mbx_shut01");
  const row = await rowOf(h);
  assert.equal(row?.lastPreview, CLOSED + " newest words");
  assert.equal(row?.unreadCount, 2);
  assert.deepEqual(row?.mailboxIds, ["mbx_open01"]);
  assert.ok(!JSON.stringify(row).includes("mbx_shut01"));
  assert.equal((await listByContact({ ...h.ctx }, { mailboxId: "mbx_open01" })).rows.length, 1);
  assert.equal((await thread({ ...h.ctx }, { conversationId: c })).items.length, 2);
  h.denied.add("mailbox:mbx_open01");
  assert.ok(!JSON.stringify(await listByContact({ ...h.ctx }, {})).includes(CLOSED));
});

test("a conversation wholly closed to the person does not open by its id", async () => {
  const { h, c } = await world();
  h.denied.add("mailbox:mbx_shut01");
  h.denied.add("mailbox:mbx_open01");
  h.ctx.db.run(`UPDATE inbox_conversation SET "ownerId" = NULL, "contactId" = NULL`);
  await assert.rejects(() => thread({ ...h.ctx }, { conversationId: c }), (e) => codeOf(e) === "permission.not_found");
  await assert.rejects(() => threads({ ...h.ctx }, { conversationId: c }), (e) => codeOf(e) === "permission.not_found");
});

test("a sender name from closed mail is not shown or searched", async () => {
  const { h } = await world();
  h.ctx.db.run(`UPDATE inbox_conversation SET "contactId" = NULL, "displayName" = ?`, "Zebonly Person");
  h.denied.add("mailbox:mbx_shut01");
  assert.ok(!JSON.stringify(await listByContact({ ...h.ctx }, {})).includes("Zebonly"));
  assert.equal((await listByContact({ ...h.ctx }, { query: "zebonly" })).rows.length, 0);
});

test("mail that reached a private mailbox first is in the team's Inbox once a shared one has it", async () => {
  const h = harness({ contacts: [{ ...LEE }], mailboxes: [box("mbx_open01"), box("mbx_priv01")] });
  h.mail.set("eml_p", { id: "eml_p", threadId: "thr_p", subject: "Both", from: "pat@acme.test", to: ["us@vyre.test"] });
  const first = link({ address: "pat@acme.test", id: "eml_p", mailboxId: "mbx_priv01", at: NOW + HOUR, preview: "both words" });
  const mine = (await linkMessage(h.ctx, { ...first, private: true, ownerId: "usr_olivia01" })).conversationId;
  const shared = (await linkMessage(h.ctx, link({ address: "pat@acme.test", id: "eml_p", mailboxId: "mbx_open01", at: NOW + HOUR }))).conversationId;
  assert.notEqual(shared, mine);
  h.denied.add("mailbox:mbx_priv01");
  const rows = (await listByContact({ ...h.ctx }, { query: "both words" })).rows;
  assert.deepEqual(rows.map((r) => [r.id, r.mailboxIds]), [[shared, ["mbx_open01"]]]);
  assert.equal((await thread({ ...h.ctx }, { conversationId: shared })).items.length, 1);
  h.denied.add("mailbox:mbx_open01");
  h.denied.delete("mailbox:mbx_priv01");
  assert.equal((await thread({ ...h.ctx }, { conversationId: shared })).items.length, 1, "the private mailbox still opens it");
});

test("a move that fails halfway leaves the mail where it was, with its words", async () => {
  const h = harness({ contacts: [{ ...LEE }], mailboxes: [box("mbx_open01"), box("mbx_priv01")] });
  h.mail.set("eml_p", { id: "eml_p", threadId: "thr_p", subject: "Both", from: "pat@acme.test", to: ["us@vyre.test"] });
  const first = link({ address: "pat@acme.test", id: "eml_p", mailboxId: "mbx_priv01", at: NOW + HOUR, preview: "both words" });
  await linkMessage(h.ctx, { ...first, private: true, ownerId: "usr_olivia01" });
  const run = h.ctx.db.run;
  h.ctx.db.run = (sql, ...args) => {
    if (sql.startsWith("INSERT INTO inbox_item")) throw new Error("the write fails");
    return run.call(h.ctx.db, sql, ...args);
  };
  const again = link({ address: "pat@acme.test", id: "eml_p", mailboxId: "mbx_open01", at: NOW + HOUR });
  await assert.rejects(() => linkMessage(h.ctx, again));
  assert.equal((await listByContact({ ...h.ctx }, { query: "both words" })).rows.length, 1);
  h.ctx.db.run = run;
  const shared = (await linkMessage(h.ctx, again)).conversationId;
  assert.deepEqual((await listByContact({ ...h.ctx }, { query: "both words" })).rows.map((r) => r.id), [shared]);
});
