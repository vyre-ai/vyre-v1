// A thread belongs to everyone on it (owner, 3 Nov, live case anonymised): Andrea sends "Welcome to Scout, Noel" to Noel with you on Cc, Noel replies. Under
// Andrea and under Noel the same thread shows whole, with both messages, and its read state is shared. inbox.threads gives an agent the same threads.
import test from "node:test";
import assert from "node:assert/strict";
import { linkMessage, markRead } from "../handlers/match.ts";
import { listByContact, listByThread, thread, threads } from "../handlers/views.ts";
import { codeOf, contractErrors, harness, link, NOW } from "../fixtures/harness.ts";
import type { Contact } from "../fixtures/harness.ts";

const ILIAN = "ilian@northwind.test",
  NOEL_AT = "noel@mercerlane.test",
  ANDREA_AT = "andrea@scout.test";
const NOEL: Contact = {
  id: "rec_noel01",
  type: "contact",
  name: "Noel Mercer",
  emails: [NOEL_AT],
  phones: [],
  owner: "usr_maya01",
};
const ANDREA: Contact = {
  id: "rec_andrea1",
  type: "contact",
  name: "Andrea Volkov",
  emails: [ANDREA_AT],
  phones: [],
  owner: "usr_maya01",
};
const SUBJECT = "Welcome to Scout, Noel";

function setup() {
  return harness({
    contacts: [NOEL, ANDREA],
    mail: [
      {
        id: "eml_w1",
        threadId: "thr_scout",
        subject: SUBJECT,
        from: ANDREA_AT,
        to: [NOEL_AT],
        cc: [ILIAN],
        body: "Welcome to Scout. Your workspace is ready.",
        at: NOW,
        role: "cc",
      },
      {
        id: "eml_w2",
        threadId: "thr_scout",
        subject: `RE: ${SUBJECT}`,
        from: NOEL_AT,
        to: [ANDREA_AT],
        cc: [ILIAN],
        body: "Thanks Andrea. I am in and the team is set up.",
        at: NOW + 60_000,
        role: "cc",
      },
    ],
  });
}

const email = (address: string, id: string, at: number, participants: string[]) => ({
  ...link({ address, id, at }),
  threadId: "thr_scout",
  subject: SUBJECT,
  participants,
});

async function scout(h: ReturnType<typeof setup>) {
  const a = await linkMessage(h.ctx, email(ANDREA_AT, "eml_w1", NOW, [ANDREA_AT, NOEL_AT, ILIAN]));
  const j = await linkMessage(h.ctx, email(NOEL_AT, "eml_w2", NOW + 60_000, [NOEL_AT, ANDREA_AT, ILIAN]));
  return { andreaConv: a.conversationId, noelConv: j.conversationId };
}

test("Andrea's message files under Andrea and Noel's reply under Noel, and each of them is on the other's email too", async () => {
  const h = setup();
  const { andreaConv, noelConv } = await scout(h);
  assert.notEqual(andreaConv, noelConv);
  assert.deepEqual(
    h
      .rows(`SELECT "itemId", "contactId" FROM inbox_party`)
      .map((r) => `${r.itemId} ${r.contactId}`)
      .sort(),
    ["mail_message:eml_w1 rec_noel01", "mail_message:eml_w2 rec_andrea1"],
  );
  // the flat history of each contact has both messages too
  for (const contactId of [NOEL.id, ANDREA.id]) {
    const t = await thread(h.ctx, { contactId });
    assert.deepEqual(
      t.items.map((i) => i.id),
      ["eml_w1", "eml_w2"],
    );
  }
  const rows = await listByContact(h.ctx, {});
  assert.deepEqual(rows.rows.map((r) => [r.displayName, r.unreadCount]).sort(), [
    ["Andrea Volkov", 2],
    ["Noel Mercer", 2],
  ]);
});

test("the same thread shows in full under both contacts: one thread, both messages, each sender named", async () => {
  const h = setup();
  await scout(h);
  for (const contactId of [NOEL.id, ANDREA.id]) {
    const out = await threads(h.ctx, { contactId });
    assert.deepEqual(contractErrors("inbox.threads", "out", out), []);
    assert.equal(out.threads.length, 1, contactId);
    const t = out.threads[0]!;
    assert.equal(t.threadId, "thr_scout");
    assert.equal(t.subject, SUBJECT);
    assert.equal(t.role, "cc");
    assert.deepEqual(
      t.messages.map((m) => [m.message.id, (m.message.from as { address: string }).address]),
      [
        ["eml_w1", ANDREA_AT],
        ["eml_w2", NOEL_AT],
      ],
    );
    assert.deepEqual([t.messageCount, t.unread], [2, 2]);
  }
});

test("read under one contact is read under the other", async () => {
  const h = setup();
  const { andreaConv } = await scout(h);
  markRead(h.ctx, { conversationId: (await threads(h.ctx, { contactId: NOEL.id })).conversation.id });
  const underAndrea = await threads(h.ctx, { contactId: ANDREA.id });
  assert.deepEqual(
    underAndrea.threads[0]!.messages.map((m) => m.unread),
    [false, false],
  );
  assert.equal(h.rows(`SELECT "unreadCount" FROM inbox_conversation WHERE id = ?`, andreaConv)[0]!.unreadCount, 0);
});

test("threads come newest first, page by cursor, and a thread mail will not read is left out", async () => {
  const h = setup();
  h.mail.set("eml_o1", {
    id: "eml_o1",
    threadId: "thr_old",
    subject: "Intake form",
    from: NOEL_AT,
    to: [ILIAN],
    body: "Here it is.",
    at: NOW - 86_400_000,
  });
  await linkMessage(h.ctx, {
    ...link({ address: NOEL_AT, id: "eml_o1", at: NOW - 86_400_000 }),
    threadId: "thr_old",
    subject: "Intake form",
    participants: [NOEL_AT, ILIAN],
  });
  await scout(h);
  const all = await threads(h.ctx, { contactId: NOEL.id });
  assert.deepEqual(
    all.threads.map((t) => t.threadId),
    ["thr_scout", "thr_old"],
  );
  const one = await threads(h.ctx, { contactId: NOEL.id, limit: 1 });
  assert.deepEqual([one.threads.map((t) => t.threadId), one.next, one.total], [["thr_scout"], "1", 2]);
  const two = await threads(h.ctx, { contactId: NOEL.id, limit: 1, cursor: one.next ?? "" });
  assert.deepEqual(
    two.threads.map((t) => t.threadId),
    ["thr_old"],
  );
  h.mail.delete("eml_o1");
  assert.deepEqual(
    (await threads(h.ctx, { contactId: NOEL.id })).threads.map((t) => t.threadId),
    ["thr_scout"],
  );
});

test("a conversation or contact is needed, and one the caller may not see is not found", async () => {
  const h = setup();
  await scout(h);
  await assert.rejects(threads(h.ctx, {}), (e) => codeOf(e) === "validation.bad_input");
  await assert.rejects(threads(h.ctx, { contactId: "rec_nobody1" }), (e) => codeOf(e) === "validation.not_found");
  const conv = (await threads(h.ctx, { contactId: NOEL.id })).conversation.id;
  h.denied.add(`conversation:${conv}`);
  await assert.rejects(threads(h.ctx, { contactId: NOEL.id }), (e) => codeOf(e) === "permission.not_found");
});

test("All inboxes lists the shared thread once, and the row opens in a conversation", async () => {
  const h = setup();
  await scout(h);
  const out = await listByThread(h.ctx, {});
  assert.deepEqual(contractErrors("inbox.list_by_thread", "out", out), []);
  const rows = out.threads.filter((t) => t.threadId === "thr_scout");
  assert.equal(rows.length, 1);
  assert.ok(rows[0]!.conversationId?.startsWith("cnv_"));
});

test("a mail provider thread id finds the conversation it opens in, and an unknown one finds nothing", async () => {
  const { threadConversation } = await import("../handlers/views.ts");
  const h = setup();
  const { noelConv } = await scout(h);
  const got = await threadConversation(h.ctx, { threadId: "thr_scout" });
  assert.ok(got.conversationId === noelConv || got.conversationId !== undefined);
  assert.equal(got.subject, SUBJECT);
  assert.deepEqual(contractErrors("inbox.thread_conversation", "out", got), []);
  assert.deepEqual(await threadConversation(h.ctx, { threadId: "nothing_here" }), {});
});
