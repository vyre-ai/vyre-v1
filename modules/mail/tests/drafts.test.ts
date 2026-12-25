// mail.draft, mail.drafts.list, mail.drafts.discard: a draft is a mail_message row (status draft, direction out) that nothing sends.
// An agent draft carries the Gate line; a person editing it does not clear who drafted it.
import test from "node:test";
import assert from "node:assert/strict";
import { draft, draftsDiscard, draftsList } from "../handlers/drafts.ts";
import { ingest } from "../handlers/ingest.ts";
import { codeOf, contractErrors, harness, letter, NOW, seedMailbox } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const MBX = "mbx_maya";
const PERSON = { kind: "person", id: "usr_maya01" } as const;
const AGENT = { kind: "agent", id: "agt_scout01" } as const;

function setup(opts: Parameters<typeof harness>[0] = {}): Harness {
  const h = harness(opts);
  seedMailbox(h, MBX, "maya@vyre.test", { kind: "personal", provider: "google", ownerId: "usr_maya01" });
  return h;
}

let keys = 0;
const key = (): string => `idem-${++keys}`;
const row = (h: Harness, id: string) => h.rows(`SELECT * FROM mail_message WHERE id = ?`, id)[0]!;
const body = (h: Harness, id: string) => h.rows(`SELECT * FROM mail_body WHERE "messageId" = ?`, id)[0]!;
const addrs = (json: unknown): string[] => (JSON.parse(String(json)) as { address: string }[]).map((p) => p.address);

test("a person's draft is saved as a draft row with no Gate line", async () => {
  const h = setup();
  const out = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "Pat@Acme.test", name: "Pat Lee" }],
    subject: "Hello Pat",
    text: "Thanks for your time.",
    idempotencyKey: key(),
  });
  assert.deepEqual(contractErrors("mail.draft", "out", out), []);
  assert.equal(out.gateLine, undefined);
  const r = row(h, out.draftId);
  assert.deepEqual(
    [r.status, r.direction, r.fromAddress, r.subject, r.version],
    ["draft", "out", "maya@vyre.test", "Hello Pat", 1],
  );
  assert.equal(r.providerId, null);
  assert.equal(r.rfcMessageId, null);
  assert.equal(r.draftedByAgent, null);
  assert.equal(r.threadId, out.draftId);
  assert.deepEqual(JSON.parse(String(r.toAddresses)), [{ address: "pat@acme.test", name: "Pat Lee" }]);
  assert.equal(body(h, out.draftId).text, "Thanks for your time.");
  assert.deepEqual(
    h.named("mail_draft.saved").map((e) => e.payload),
    [{ draftId: out.draftId, mailboxId: MBX }],
  );
  assert.equal(h.calls("mail.send").length, 0);
});

test("an agent draft carries the Gate line and its agent", async () => {
  const h = setup({ principal: AGENT });
  const out = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Follow up",
    text: "Hi Pat",
    idempotencyKey: key(),
  });
  assert.match(out.gateLine ?? "", /person approves/);
  assert.equal(row(h, out.draftId).draftedByAgent, "agt_scout01");
  assert.equal(h.named("mail_draft.saved")[0]?.payload.byAgent, "agt_scout01");
  assert.deepEqual(contractErrors("mail.draft", "out", out), []);
});

test("a person editing an agent draft keeps who drafted it and the Gate line", async () => {
  const h = setup({ principal: AGENT });
  const made = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Follow up",
    text: "Hi Pat",
    idempotencyKey: key(),
  });
  h.ctx.principal = PERSON;
  h.advance(60_000);
  const edited = await draft(h.ctx, {
    mailboxId: MBX,
    draftId: made.draftId,
    subject: "Following up",
    text: "Hi Pat, quick note.",
    idempotencyKey: key(),
  });
  assert.equal(edited.draftId, made.draftId);
  assert.ok(edited.gateLine);
  const r = row(h, made.draftId);
  assert.deepEqual(
    [r.subject, r.version, r.draftedByAgent, r.sentAt],
    ["Following up", 2, "agt_scout01", NOW + 60_000],
  );
  assert.deepEqual(addrs(r.toAddresses), ["pat@acme.test"]); // untouched fields stay
  assert.equal(body(h, made.draftId).text, "Hi Pat, quick note.");
  assert.equal(h.rows(`SELECT id FROM mail_message`).length, 1);
});

test("a person who edits an agent's draft teaches it: one correction to memory with what was and what is now, once per edit; their own draft and an agent's edit teach nothing", async () => {
  const h = setup({ principal: AGENT });
  const made = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Follow up",
    text: "Hi Pat, I hope you are well. Here is the long version.",
    idempotencyKey: key(),
  });
  assert.equal(
    h.calls("memory.corrections.record").length,
    0,
    "the agent writing its own draft is nobody's correction",
  );
  h.ctx.principal = PERSON;
  h.advance(60_000);
  await draft(h.ctx, { mailboxId: MBX, draftId: made.draftId, text: "Hi Pat, quick note.", idempotencyKey: key() });
  const rec = h.calls("memory.corrections.record");
  assert.equal(rec.length, 1);
  assert.deepEqual(rec[0]!.input, {
    agentId: "agt_scout01",
    how: "edit",
    was: "Hi Pat, I hope you are well. Here is the long version.",
    now: "Hi Pat, quick note.",
    ref: `${made.draftId}:v1`,
  });
  // saving it again with the same words (a change of subject only) is not a correction
  await draft(h.ctx, { mailboxId: MBX, draftId: made.draftId, subject: "Following up", idempotencyKey: key() });
  assert.equal(h.calls("memory.corrections.record").length, 1);
  // a person's own draft, edited by them, teaches nothing
  const mine = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Mine",
    text: "One",
    idempotencyKey: key(),
  });
  await draft(h.ctx, { mailboxId: MBX, draftId: mine.draftId, text: "Two", idempotencyKey: key() });
  assert.equal(h.calls("memory.corrections.record").length, 1);
});

test("one recipient field: an address appears once, To before Cc before Bcc", async () => {
  const h = setup();
  const out = await draft(h.ctx, {
    mailboxId: MBX,
    subject: "Team",
    text: "x",
    idempotencyKey: key(),
    to: [{ address: "a@x.test" }, { address: "B@x.test" }],
    cc: [{ address: "b@x.test" }, { address: "c@x.test" }],
    bcc: [{ address: "a@x.test" }, { address: "c@x.test" }, { address: "d@x.test" }],
  });
  const r = row(h, out.draftId);
  assert.deepEqual(addrs(r.toAddresses), ["a@x.test", "b@x.test"]);
  assert.deepEqual(addrs(r.ccAddresses), ["c@x.test"]);
  assert.deepEqual(addrs(body(h, out.draftId).bcc), ["d@x.test"]);
});

test("the same idempotency key returns the same draft and writes nothing more", async () => {
  const h = setup();
  const k = key();
  const a = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Once",
    idempotencyKey: k,
  });
  const b = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Once",
    idempotencyKey: k,
  });
  assert.equal(a.draftId, b.draftId);
  assert.equal(h.rows(`SELECT id FROM mail_message`).length, 1);
  assert.equal(h.named("mail_draft.saved").length, 1);
});

test("a reply draft takes the thread, the subject and the sender of the message it answers", async () => {
  const h = setup({ contacts: { "pat@acme.test": [{ recordId: "rec_pat01", score: 0.9 }] } });
  const got = await ingest(
    h.ctx,
    letter("pat@acme.test", "<q@acme.test>", "g-q", { mailboxId: MBX, subject: "Question", threadKey: "thread-q" }),
  );
  const out = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: got.messageId,
    text: "Yes.",
    idempotencyKey: key(),
  });
  const r = row(h, out.draftId);
  assert.equal(r.subject, "Re: Question");
  assert.equal(r.threadId, "thread-q");
  assert.equal(r.contactId, "rec_pat01");
  assert.deepEqual(addrs(r.toAddresses), ["pat@acme.test"]);
  const answered = await ingest(
    h.ctx,
    letter("pat@acme.test", "<q2@acme.test>", "g-q2", { mailboxId: MBX, subject: "Re: Question" }),
  );
  const again = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: answered.messageId,
    text: "Thanks.",
    idempotencyKey: key(),
  });
  assert.equal(row(h, again.draftId).subject, "Re: Question"); // no second Re:
});

test("a reply to mail we sent goes to its recipients and never to ourselves", async () => {
  const h = setup();
  const sent = await ingest(
    h.ctx,
    letter("maya@vyre.test", "<s@vyre.test>", "g-s", {
      mailboxId: MBX,
      direction: "out",
      to: [{ address: "pat@acme.test" }, { address: "maya@vyre.test" }],
    }),
  );
  const out = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: sent.messageId,
    subject: "Re: Hello",
    idempotencyKey: key(),
  });
  assert.deepEqual(addrs(row(h, out.draftId).toAddresses), ["pat@acme.test"]);
});

test("a reply to a message that is not in this mailbox is refused", async () => {
  const h = setup();
  seedMailbox(h, "mbx_other", "other@vyre.test");
  const got = await ingest(h.ctx, letter("pat@acme.test", "<o@acme.test>", "g-o", { mailboxId: "mbx_other" }));
  await assert.rejects(
    () => draft(h.ctx, { mailboxId: MBX, replyToMessageId: got.messageId, idempotencyKey: key() }),
    (e) => codeOf(e) === "validation.not_found",
  );
  assert.equal(h.rows(`SELECT id FROM mail_message WHERE status = ?`, "draft").length, 0);
});

test("attachments are kept as file ids and checked", async () => {
  const h = setup();
  const out = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "pat@acme.test" }],
    subject: "Files",
    attachments: ["fil_a1", "fil_b2"],
    idempotencyKey: key(),
  });
  assert.deepEqual(JSON.parse(String(row(h, out.draftId).attachments)), [{ fileId: "fil_a1" }, { fileId: "fil_b2" }]);
  await assert.rejects(
    () => draft(h.ctx, { mailboxId: MBX, attachments: ["file one"], idempotencyKey: key() }),
    (e) => codeOf(e) === "validation.bad_input",
  );
});

test("an edit must name a draft of the same mailbox", async () => {
  const h = setup();
  seedMailbox(h, "mbx_other", "other@vyre.test");
  const made = await draft(h.ctx, { mailboxId: MBX, subject: "Mine", idempotencyKey: key() });
  await assert.rejects(
    () => draft(h.ctx, { mailboxId: "mbx_other", draftId: made.draftId, idempotencyKey: key() }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  await assert.rejects(
    () => draft(h.ctx, { mailboxId: MBX, draftId: "eml_nothere", idempotencyKey: key() }),
    (e) => codeOf(e) === "validation.not_found",
  );
  const got = await ingest(h.ctx, letter("pat@acme.test", "<n@acme.test>", "g-n", { mailboxId: MBX }));
  await assert.rejects(
    () => draft(h.ctx, { mailboxId: MBX, draftId: got.messageId, idempotencyKey: key() }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
});

test("bad input is refused before anything is written", async () => {
  const h = setup();
  const bad = [
    { mailboxId: "box" },
    { mailboxId: "mbx_nope" },
    { to: [{ address: "nope" }] },
    { idempotencyKey: "" },
    { contactId: "pat" },
    { replyToMessageId: "msg_1" },
    { to: "pat@acme.test" as unknown as { address: string }[] },
  ];
  for (const patch of bad) {
    await assert.rejects(
      () => draft(h.ctx, { mailboxId: MBX, idempotencyKey: key(), ...patch }),
      (e) => ["validation.bad_input", "validation.not_found"].includes(codeOf(e)),
      JSON.stringify(patch),
    );
  }
  assert.equal(h.rows(`SELECT id FROM mail_message`).length, 0);
});

// ---- list

async function three(h: Harness): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, who] of ["pat", "kim", "lee"].entries()) {
    const out = await draft(h.ctx, {
      mailboxId: MBX,
      to: [{ address: `${who}@acme.test` }],
      subject: `Draft ${i}`,
      ...(who === "kim" ? { contactId: "rec_kim01" } : {}),
      idempotencyKey: key(),
    });
    ids.push(out.draftId);
    h.advance(1000);
  }
  return ids;
}

test("drafts list newest first, filtered by mailbox and contact, with a cursor", async () => {
  const h = setup();
  const [a, b, c] = await three(h);
  const all = await draftsList(h.ctx, {});
  assert.deepEqual(
    all.drafts.map((d) => d.id),
    [c, b, a],
  );
  assert.equal(all.total, 3);
  assert.equal(all.next, undefined);
  assert.deepEqual(contractErrors("mail.drafts.list", "out", all), []);
  const page1 = await draftsList(h.ctx, { mailboxId: MBX, limit: 2 });
  assert.deepEqual(
    page1.drafts.map((d) => d.id),
    [c, b],
  );
  assert.equal(page1.next, "2");
  const page2 = await draftsList(h.ctx, { mailboxId: MBX, limit: 2, cursor: page1.next });
  assert.deepEqual(
    page2.drafts.map((d) => d.id),
    [a],
  );
  assert.equal(page2.next, undefined);
  assert.deepEqual(
    (await draftsList(h.ctx, { contactId: "rec_kim01" })).drafts.map((d) => d.id),
    [b],
  );
  const first = all.drafts[2]!;
  assert.deepEqual(
    [first.status, first.direction, first.from.address, first.draftedByAgent, first.isPrivate],
    ["draft", "out", "maya@vyre.test", undefined, false],
  );
});

test("the list leaves out discarded drafts, received mail and mailboxes the caller may not read", async () => {
  const h = setup();
  seedMailbox(h, "mbx_secret", "secret@vyre.test", { kind: "personal", provider: "google", ownerId: "usr_other" });
  const [a, b] = await three(h);
  await draft(h.ctx, { mailboxId: "mbx_secret", subject: "Not yours", idempotencyKey: key() });
  await ingest(h.ctx, letter("pat@acme.test", "<m@acme.test>", "g-m", { mailboxId: MBX }));
  await draftsDiscard(h.ctx, { draftId: a! });
  h.denied.add("mbx_secret");
  const out = await draftsList(h.ctx, {});
  assert.equal(out.drafts.length, 2);
  assert.ok(out.drafts.every((d) => d.mailboxId === MBX && d.id !== a));
  assert.equal(out.total, 2);
  assert.ok(out.drafts.some((d) => d.id === b));
});

test("list refuses a malformed filter, limit or cursor", async () => {
  const h = setup();
  for (const input of [
    { mailboxId: "box" },
    { contactId: "pat" },
    { limit: 0 },
    { limit: 501 },
    { cursor: "-1" },
    { cursor: "x" },
  ]) {
    await assert.rejects(
      () => draftsList(h.ctx, input),
      (e) => codeOf(e) === "validation.bad_input",
      JSON.stringify(input),
    );
  }
});

// ---- discard

test("discard removes the draft from the list and says so once", async () => {
  const h = setup();
  const made = await draft(h.ctx, { mailboxId: MBX, subject: "Oops", idempotencyKey: key() });
  const out = await draftsDiscard(h.ctx, { draftId: made.draftId });
  assert.deepEqual(out, { discarded: true });
  assert.deepEqual(contractErrors("mail.drafts.discard", "out", out), []);
  assert.equal(row(h, made.draftId).deleted_at, NOW);
  assert.deepEqual(
    h.named("mail_draft.discarded").map((e) => e.payload),
    [{ draftId: made.draftId }],
  );
  assert.equal((await draftsList(h.ctx, {})).drafts.length, 0);
  await assert.rejects(
    () => draftsDiscard(h.ctx, { draftId: made.draftId }),
    (e) => codeOf(e) === "validation.not_found",
  );
});

test("discard refuses mail that is not a draft, a draft the caller may not use, and a bad id", async () => {
  const h = setup();
  const got = await ingest(h.ctx, letter("pat@acme.test", "<d@acme.test>", "g-d", { mailboxId: MBX }));
  await assert.rejects(
    () => draftsDiscard(h.ctx, { draftId: got.messageId }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  const made = await draft(h.ctx, { mailboxId: MBX, subject: "Locked", idempotencyKey: key() });
  h.denied.add(MBX);
  await assert.rejects(
    () => draftsDiscard(h.ctx, { draftId: made.draftId }),
    (e) => codeOf(e) === "permission.no_grant",
  );
  await assert.rejects(
    () => draftsDiscard(h.ctx, { draftId: "nope" }),
    (e) => codeOf(e) === "validation.bad_input",
  );
  assert.equal(row(h, made.draftId).deleted_at, null);
});

test("one pending draft per thread per agent: a new draft by the same agent on the thread takes the old one's place, and the earlier text is one click away", async () => {
  const h = setup({ principal: AGENT, contacts: { "noel@birch.test": [{ recordId: "rec_noel1", score: 0.9 }] } });
  const got = await ingest(
    h.ctx,
    letter("noel@birch.test", "<j@birch.test>", "g-j", { mailboxId: MBX, subject: "Call", threadKey: "thread-j" }),
  );
  const first = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: got.messageId,
    text: "Thursday 3:00 am Pakistan time works.",
    idempotencyKey: key(),
  });
  h.advance(60_000);
  const second = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: got.messageId,
    text: "2:00 PM Pacific works.",
    idempotencyKey: key(),
  });
  assert.equal(second.draftId, first.draftId, "the same draft, updated");
  const list = await draftsList(h.ctx, { contactId: "rec_noel1" });
  assert.equal(list.drafts.length, 1, "one draft for the thread");
  assert.deepEqual(contractErrors("mail.drafts.list", "out", list), []);
  assert.equal(list.drafts[0]!.snippet.includes("2:00 PM"), true);
  assert.deepEqual(
    [list.drafts[0]!.earlier?.text, list.drafts[0]!.earlier?.at],
    ["Thursday 3:00 am Pakistan time works.", NOW],
  );
  // another agent on the same thread has its own draft; the same agent on another thread too
  const other = await draft({ ...h.ctx, principal: { kind: "agent", id: "agt_other01" } } as never, {
    mailboxId: MBX,
    replyToMessageId: got.messageId,
    text: "A second opinion.",
    idempotencyKey: key(),
  });
  assert.notEqual(other.draftId, first.draftId);
  assert.equal((await draftsList(h.ctx, { contactId: "rec_noel1" })).drafts.length, 2);
  // a person's own draft is never replaced by an agent's
  h.ctx.principal = PERSON;
  const mine = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: got.messageId,
    text: "My own words.",
    idempotencyKey: key(),
  });
  assert.notEqual(mine.draftId, first.draftId);
});

test("By contact shows only drafts to or from that contact: a draft to someone else filed under the contact is not theirs", async () => {
  const h = setup({
    principal: AGENT,
    contacts: {
      "noel@birch.test": [{ recordId: "rec_noel1", score: 0.9 }],
      "omar@mail.test": [{ recordId: "rec_omar", score: 0.9 }],
    },
  });
  const got = await ingest(
    h.ctx,
    letter("noel@birch.test", "<j@birch.test>", "g-j", { mailboxId: MBX, subject: "Call", threadKey: "thread-j" }),
  );
  // the agent was asked in Noel's chat, writes to Omar, and names Noel as the contact
  const wrong = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "omar@mail.test" }],
    subject: "Cold email setup",
    text: "Omar, the setup is ready.",
    contactId: "rec_noel1",
    idempotencyKey: key(),
  });
  assert.equal(row(h, wrong.draftId).contactId, null, "not filed under Noel");
  const right = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: got.messageId,
    text: "Noel, the call is set.",
    idempotencyKey: key(),
  });
  assert.equal(row(h, right.draftId).contactId, "rec_noel1");
  assert.deepEqual(
    (await draftsList(h.ctx, { contactId: "rec_noel1" })).drafts.map((d) => d.id),
    [right.draftId],
  );
  // an older row already filed under the wrong contact is left out of the list as well
  h.ctx.db.run(`UPDATE mail_message SET "contactId" = ? WHERE id = ?`, "rec_noel1", wrong.draftId);
  assert.deepEqual(
    (await draftsList(h.ctx, { contactId: "rec_noel1" })).drafts.map((d) => d.id),
    [right.draftId],
  );
});

test("two contacts who share a Cc: each contact's view shows only the drafts addressed to them, and the shared Cc files nothing under the other", async () => {
  const h = setup({
    principal: AGENT,
    contacts: {
      "noel@birch.test": [{ recordId: "rec_noel1", score: 0.9 }],
      "omar@mail.test": [{ recordId: "rec_omar", score: 0.9 }],
      "alina@northwind.test": [{ recordId: "rec_alina", score: 0.9 }],
    },
  });
  const noel = await ingest(
    h.ctx,
    letter("noel@birch.test", "<j@birch.test>", "g-j", { mailboxId: MBX, subject: "Call", threadKey: "thread-j" }),
  );
  const omar = await ingest(
    h.ctx,
    letter("omar@mail.test", "<o@mail.test>", "g-o", {
      mailboxId: MBX,
      subject: "Cold email setup",
      threadKey: "thread-o",
    }),
  );
  const forNoel = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: noel.messageId,
    cc: [{ address: "alina@northwind.test", contactId: "rec_alina" } as never],
    text: "Noel, the call is set.",
    idempotencyKey: key(),
  });
  const forOmar = await draft(h.ctx, {
    mailboxId: MBX,
    replyToMessageId: omar.messageId,
    cc: [{ address: "alina@northwind.test", contactId: "rec_alina" } as never],
    text: "Omar, the setup is ready.",
    contactId: "rec_noel1",
    idempotencyKey: key(),
  });
  assert.equal(row(h, forNoel.draftId).contactId, "rec_noel1");
  assert.equal(
    row(h, forOmar.draftId).contactId,
    "rec_omar",
    "the agent named Noel, the draft is to Omar: it is filed under Omar",
  );
  assert.deepEqual(
    (await draftsList(h.ctx, { contactId: "rec_noel1" })).drafts.map((d) => d.id),
    [forNoel.draftId],
  );
  assert.deepEqual(
    (await draftsList(h.ctx, { contactId: "rec_omar" })).drafts.map((d) => d.id),
    [forOmar.draftId],
  );
  assert.deepEqual(
    (await draftsList(h.ctx, { contactId: "rec_alina" })).drafts.map((d) => d.id),
    [],
    "Cc is not an address the draft is for",
  );
});

// ---- the owner's Inbox, 16 Nov 2026: two cards to one person with one subject, and drafts for other people in a conversation

test("the same agent writing the same new email twice (naming no message it answers) leaves ONE pending draft; another recipient, another agent and a person's own draft stay their own", async () => {
  const h = setup({ principal: AGENT });
  const first = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "noel@birch.test" }],
    subject: "Re: Claude in Chrome for Clio Grow",
    text: "Confirmed for Wednesday 4 November, 2:00 PM PST.",
    idempotencyKey: key(),
  });
  h.advance(60_000);
  const second = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "Noel@Birch.test" }],
    subject: "RE:  claude in chrome for Clio Grow",
    text: "Confirmed for Wednesday, 4 November at 2:00 pm Pacific time.",
    idempotencyKey: key(),
  });
  assert.equal(second.draftId, first.draftId, "the newer wording takes the place of the older");
  const list = await draftsList(h.ctx, { address: "noel@birch.test" });
  assert.equal(list.drafts.length, 1);
  assert.equal(
    list.drafts[0]!.earlier?.text,
    "Confirmed for Wednesday 4 November, 2:00 PM PST.",
    "the earlier text is kept",
  );
  const elsewhere = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "omar@mail.test" }],
    subject: "Re: Claude in Chrome for Clio Grow",
    text: "For Omar.",
    idempotencyKey: key(),
  });
  assert.notEqual(elsewhere.draftId, first.draftId, "other people in To: another email");
  const other = await draft({ ...h.ctx, principal: { kind: "agent", id: "agt_other01" } } as never, {
    mailboxId: MBX,
    to: [{ address: "noel@birch.test" }],
    subject: "Re: Claude in Chrome for Clio Grow",
    text: "A second opinion.",
    idempotencyKey: key(),
  });
  assert.notEqual(other.draftId, first.draftId, "another agent's draft is its own");
  h.ctx.principal = PERSON;
  const mine = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "noel@birch.test" }],
    subject: "Re: Claude in Chrome for Clio Grow",
    text: "My own words.",
    idempotencyKey: key(),
  });
  assert.notEqual(mine.draftId, first.draftId, "a person's own draft is never merged into an agent's");
});

test("drafts by address: a conversation with someone who is not a contact yet gets only the drafts written to them (To or Cc), whatever the case, and nobody's address gets none", async () => {
  const h = setup({ principal: AGENT });
  const toUlric = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "ulric@nowhere.test" }],
    subject: "Your application",
    text: "Thank you.",
    idempotencyKey: key(),
  });
  const ccUlric = await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "noel@birch.test" }],
    cc: [{ address: "Ulric@Nowhere.test" }],
    subject: "Intro",
    text: "Meet Ulric.",
    idempotencyKey: key(),
  });
  await draft(h.ctx, {
    mailboxId: MBX,
    to: [{ address: "omar@mail.test" }],
    subject: "Cold email setup",
    text: "For Omar only.",
    idempotencyKey: key(),
  });
  const mine = await draftsList(h.ctx, { address: "ULRIC@nowhere.test" });
  assert.deepEqual(contractErrors("mail.drafts.list", "in", { address: "ulric@nowhere.test" }), []);
  assert.deepEqual(mine.drafts.map((d) => d.id).sort(), [toUlric.draftId, ccUlric.draftId].sort());
  assert.equal(mine.total, 2);
  assert.equal((await draftsList(h.ctx, { address: "nobody@drafts.invalid" })).drafts.length, 0);
  assert.equal(
    (await draftsList(h.ctx, {})).drafts.length,
    3,
    "no filter still lists the mailbox's drafts for the Drafts view",
  );
});
