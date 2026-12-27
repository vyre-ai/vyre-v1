// A repeat of a request is answered with what the first one did, and only for the one who sent the first. Two people who happen to use the same key each get their own message or draft, never the other's.
// The one note that is not the sender's: a message that was taken back stays back, although the server and not the sender makes the call at its time.
import test from "node:test";
import assert from "node:assert/strict";
import { draft } from "../handlers/drafts.ts";
import { connect } from "../handlers/ingest.ts";
import { send, sendAs } from "../handlers/send.ts";
import type { SendIn } from "../handlers/send.ts";
import { sendCancel } from "../handlers/undo.ts";
import { rig, sendIn, row } from "./send.rig.test.ts";
import type { Rig } from "./send.rig.test.ts";

const as = (r: Rig, id: string, kind: "person" | "agent" | "service" = "person", actingFor?: string) => ({
  ...r.ctx,
  principal: { kind, id },
  ...(actingFor === undefined ? {} : { actingFor }),
});
const words = (r: Rig, mailboxId: string, subject: string) => ({
  mailboxId,
  to: [{ address: "pat@acme.test" }],
  subject,
  text: subject,
  idempotencyKey: "same-key",
});

test("two people with the same key: both messages go out, and a repeat still sends once", async () => {
  const r = rig();
  const one = await send(as(r, "usr_ana001"), sendIn({ idempotencyKey: "same-key" }));
  const two = await send(as(r, "usr_ben001"), sendIn({ idempotencyKey: "same-key" }));
  assert.notEqual(two.messageId, one.messageId, "the second person is not told about the first person's message");
  assert.equal(r.sent().length, 2);
  assert.deepEqual(await send(as(r, "usr_ana001"), sendIn({ idempotencyKey: "same-key" })), one);
  assert.equal(r.sent().length, 2, "a repeat by the same person sends nothing");
});

test("two people with the same key: each keeps their own draft", async () => {
  const r = rig();
  const mailboxId = sendIn().mailboxId;
  const one = await draft(as(r, "usr_ana001"), words(r, mailboxId, "From Ana"));
  const two = await draft(as(r, "usr_ben001"), words(r, mailboxId, "From Ben"));
  assert.notEqual(two.draftId, one.draftId);
  assert.equal(row(r, two.draftId)!.subject, "From Ben");
  assert.equal((await draft(as(r, "usr_ana001"), words(r, mailboxId, "From Ana"))).draftId, one.draftId);
});

test("one agent that works for two people keeps their drafts apart", async () => {
  const r = rig();
  const mailboxId = sendIn().mailboxId;
  const one = await draft(as(r, "agt_shared1", "agent", "usr_ana001"), words(r, mailboxId, "For Ana"));
  const two = await draft(as(r, "agt_shared1", "agent", "usr_ben001"), words(r, mailboxId, "For Ben"));
  assert.notEqual(two.draftId, one.draftId);
});

async function takenBack(): Promise<{ r: Rig; due: SendIn; draftId: string }> {
  const r = rig();
  const { draftId } = await draft(r.ctx, words(r, sendIn().mailboxId, "Not yet"));
  await send(r.ctx, sendIn({ draftId, holdFor: 10 }));
  await sendCancel(r.ctx, { messageId: draftId });
  assert.equal(row(r, draftId)!.status, "draft", "it is a draft again");
  r.goto(r.ctx.now() + 10_000);
  return { r, due: r.scheduled[0]!.input as unknown as SendIn, draftId };
}

test("a draft that was taken back stays back when the server's timed call comes", async () => {
  const { r, due, draftId } = await takenBack();
  const out = await send(as(r, "svc_scheduler", "service"), due);
  assert.equal(out.status, "suppressed");
  assert.equal(r.sent().length, 0);
  assert.equal(row(r, draftId)!.status, "draft");
});

test("two people with the same key both undo: neither message leaves when its time comes", async () => {
  const r = rig();
  const people = ["usr_ana001", "usr_ben001"].map((id) => as(r, id));
  const ids: string[] = [];
  for (const who of people) {
    const { draftId } = await draft(who, words(r, sendIn().mailboxId, "Not yet"));
    await send(who, sendIn({ draftId, idempotencyKey: "press", holdFor: 10 }));
    ids.push(draftId);
  }
  for (const [i, who] of people.entries()) await sendCancel(who, { messageId: ids[i]! });
  r.goto(r.ctx.now() + 10_000);
  for (const [i, call] of r.scheduled.entries()) {
    // the server makes the call as whoever asked for it
    const out = await send(people[i]!, call.input as unknown as SendIn);
    assert.equal(out.status, "suppressed");
    assert.equal(row(r, ids[i]!)!.status, "draft");
  }
  assert.equal(r.sent().length, 0);
});

test("the note of a taken back message answers for no other message", async () => {
  const { r, due, draftId } = await takenBack();
  const other = await draft(as(r, "usr_ben001"), words(r, sendIn().mailboxId, "Another one"));
  const out = await send(as(r, "usr_ben001"), { ...due, draftId: other.draftId });
  assert.notEqual(out.messageId, draftId);
  assert.equal(out.status, "sent");
});

test("two people with the same key: a mail from their own mailbox goes out for both, and a repeat still sends once", async () => {
  const r = rig();
  const input = (subject: string) => ({
    mailboxId: "mbx_maya",
    to: [{ address: "pat@acme.test" }],
    subject,
    text: subject,
    idempotencyKey: "same-key",
  });
  const one = await sendAs(as(r, "usr_ana001"), input("From Ana"));
  const two = await sendAs(as(r, "usr_ben001"), input("From Ben"));
  assert.notEqual(two.messageId, one.messageId, "the second person is not told about the first person's message");
  assert.deepEqual(r.calls("google.gmail.send_message").map((c) => (c.input as { subject: string }).subject), [
    "From Ana",
    "From Ben",
  ]);
  assert.deepEqual(await sendAs(as(r, "usr_ana001"), input("From Ana")), one);
  assert.equal(r.sent().length, 2, "a repeat by the same person sends nothing");
});

test("two people with the same key: each connects their own mailbox, and nobody is handed the other's", async () => {
  const r = rig();
  const input = (name: string) => ({
    provider: "google" as const,
    address: `${name}@home.test`,
    connectionId: `gua_${(name === "ana" ? "a" : "b").repeat(32)}`,
    privacy: "private" as const,
    idempotencyKey: "same-key",
  });
  const one = await connect(as(r, "usr_ana001"), input("ana"));
  const two = await connect(as(r, "usr_ben001"), input("ben"));
  assert.equal(two.mailbox.address, "ben@home.test");
  assert.notEqual(two.mailbox.id, one.mailbox.id);
  assert.equal((await connect(as(r, "usr_ana001"), input("ana"))).mailbox.id, one.mailbox.id);
});
