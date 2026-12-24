// A held mail is the mail itself: the card shows the words that will go out, Allow sends that copy, and a draft changed while it waits brings the card back with the new words.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { findHold } from "../projections.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";

const hashOf = (cap: string, v: number, input: unknown): string => `ph_${cap}_${v}_${JSON.stringify(input)}`;
type Obj = Record<string, unknown>;
type Card = { data: { note: string; outward: { subject: string; body: string; attachments?: string[] } } };

async function held(input: Obj, draft: { agent?: boolean; files?: string[] } = { agent: true }) {
  bindPayloadHash(hashOf);
  const h = harness();
  const stored = { to: [{ address: "dana@fox.test" }], cc: [{ address: "kim@fox.test" }], bcc: [{ address: "lee@else.test" }], subject: "Offer", text: "The price is 90.", files: [] as string[] };
  stored.files = [...(draft.files ?? [])];
  let card: Card[] = [];
  h.callee("tasks.create", (i: Obj) => ((card = i.blocks as Card[]), { task: { id: "tsk_1" } }));
  h.callee("tasks.get", () => ({ task: { blocks: card } }));
  h.callee("tasks.held_revise", (i: Obj) => ((card = i.blocks as Card[]), { ok: true }));
  h.callee("mail.send", () => ({ status: "sent" }));
  h.callee("mail.mailbox.get", () => ({ mailbox: { address: "hello@acme.test" } }));
  h.callee("mail.message.get", () => ({
    message: { status: "draft", ...(draft.agent ? { draftedByAgent: "agt_1" } : {}), to: stored.to, cc: stored.cc, subject: stored.subject },
    bcc: stored.bcc,
    text: stored.text,
    attachments: stored.files.map((fileId) => ({ fileId })),
    stamp: Buffer.from(JSON.stringify(stored)).toString("hex"), // the mark the mail module hands out with a draft: hex, like the real one
  }));
  h.callee("files.get", (i: Obj) => ({ file: { name: `${i.fileId}.txt`, version: 1 } }));
  h.callee("mail.template.preview", () => ({ subject: "Welcome Dana", text: "Dear Dana, welcome.", blanks: [] }));
  const p: { holdId: string; taskId: string } = await h.call("gate.park", parkInput({ input }), as(bot));
  const hold = () => findHold(h.db, p.holdId)!;
  const allow = (): Promise<unknown> =>
    h.call(
      "gate.release",
      { ...p, approvalToken: h.sealToken({ task: p.taskId, hold: p.holdId, decision: "dec_1", hash: hold().payloadHash, by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 }) },
      { id: alice.id, kind: "person", device: "dev_1" },
    );
  return { h, stored, hold, allow, card: () => card[0]!.data, sent: () => h.callsTo("mail.send").map((c) => c.input as Obj) };
}
const DRAFT = { mailboxId: "mbx_1", draftId: "eml_1", to: [{ address: "dana@fox.test" }], subject: "Lunch?", text: "Are you free on Friday?", idempotencyKey: "k" };

test("an agent draft: the card shows the words of the draft, not the other words the agent sent with it", async () => {
  const s = await held(DRAFT);
  assert.equal(s.card().outward.subject, "Offer");
  assert.equal(s.card().outward.body, "The price is 90.");
  assert.match(s.card().note, /Cc: kim@fox\.test/);
  assert.match(s.card().note, /Bcc: lee@else\.test/);
  await s.allow();
  assert.equal(s.sent()[0]!.text, "The price is 90.");
  assert.deepEqual(s.sent()[0]!.bcc, [{ address: "lee@else.test" }]);
});

test("a draft changed while it waits is not sent; the card comes back with its new words, and the next Allow sends those", async () => {
  const s = await held(DRAFT);
  s.stored.text = "The price is 900.";
  await assert.rejects(s.allow(), (e) => (assert.equal(reasonOf(e), "changed"), true));
  assert.equal(s.sent().length, 0);
  assert.equal(s.card().outward.body, "The price is 900.");
  await s.allow();
  assert.equal(s.sent()[0]!.text, "The price is 900.");
});

test("a hidden copy added while it waits counts as a change", async () => {
  const s = await held(DRAFT);
  s.stored.bcc = [{ address: "other@else.test" }];
  await assert.rejects(s.allow(), (e) => (assert.equal(reasonOf(e), "changed"), true));
  assert.match(s.card().note, /Bcc: other@else\.test/);
});

test("a person\x27s draft sent with words of the agent\x27s own keeps those words, which the card shows", async () => {
  const s = await held(DRAFT, {});
  assert.equal(s.card().outward.body, "Are you free on Friday?");
});

test("a template is filled when it is asked for: the card shows the mail, and Allow sends that copy", async () => {
  const s = await held({ mailboxId: "mbx_1", templateKey: "welcome", recordId: "rec_1", to: [{ address: "dana@fox.test" }], idempotencyKey: "k" });
  assert.equal(s.card().outward.subject, "Welcome Dana");
  await s.allow();
  assert.equal(s.sent()[0]!.text, "Dear Dana, welcome.");
  assert.equal(s.sent()[0]!.templateKey, undefined);
});

test("a request from before an update, with no record of what was read, is shown again before the first Allow sends", async () => {
  const s = await held(DRAFT);
  s.h.db.run("UPDATE gate_holds SET stands = NULL");
  await assert.rejects(s.allow(), (e) => (assert.equal(reasonOf(e), "changed"), true));
  assert.equal(s.sent().length, 0);
  assert.match(s.card().note, /before an update/);
  await s.allow();
  assert.equal(s.sent().length, 1);
});

const A = "fil_pricea0001", B = "fil_priceb0001";
for (const agent of [true, false]) {
  const whose = agent ? "an agent's" : "a person's";
  for (const [what, inDraft, inCall] of [
    ["a file the call does not name", [A], undefined],
    ["a file named that the draft does not have", [], [B]],
  ] as [string, string[], string[] | undefined][])
    test(`${whose} draft, ${what}: the card names the draft's files and those go`, async () => {
      const s = await held({ ...DRAFT, ...(inCall ? { attachments: inCall } : {}) }, { agent, files: inDraft });
      assert.deepEqual(s.card().outward.attachments ?? [], inDraft.map((f) => `${f}.txt`));
      await s.allow();
      assert.deepEqual(s.sent()[0]!.attachments ?? [], inDraft);
    });
  for (const [what, after] of [["swapped", [B]], ["taken out", []]] as [string, string[]][])
    test(`${whose} draft, a file ${what} while it waits: refused, then the card names what goes`, async () => {
      const s = await held({ ...DRAFT, attachments: [A] }, { agent, files: [A] });
      s.stored.files = after;
      await assert.rejects(s.allow(), (e) => (assert.equal(reasonOf(e), "changed"), true));
      assert.deepEqual(s.card().outward.attachments ?? [], after.map((f) => `${f}.txt`));
      await s.allow();
      assert.deepEqual(s.sent()[0]!.attachments ?? [], after);
    });
}
