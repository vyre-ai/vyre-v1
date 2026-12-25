// While a send the person said yes to goes out, the words they read are pinned (lib/pinned-words.ts). A draft that reads differently by then is not sent.
import test from "node:test";
import assert from "node:assert/strict";
import { draft } from "../handlers/drafts.ts";
import { messageGet } from "../handlers/extra/messages.ts";
import { send, sendAs } from "../handlers/send.ts";
import { pinWords } from "../../../lib/pinned-words.ts";
import { isMarkedNoEffect } from "../../../kernel/src/idempotency/index.ts";
import { codeOf } from "../fixtures/harness.ts";
import { rig, row, sendIn } from "./send.rig.test.ts";
import type { Rig } from "./send.rig.test.ts";

const refusal = (p: Promise<unknown>): Promise<string> => p.then(() => "not refused", codeOf);
const AGENT = { kind: "agent", id: "agt_scout01" } as const;
let keys = 0;

async function drafted(r: Rig): Promise<string> {
  const person = r.ctx.principal;
  r.ctx.principal = AGENT;
  const out = await draft(r.ctx, {
    mailboxId: "mbx_maya",
    to: [{ address: "pat@acme.test", name: "Pat Lee" }],
    bcc: [{ address: "boss@acme.test" }],
    subject: "Follow up",
    text: "Read by the person",
    idempotencyKey: `pinned-${++keys}`,
  });
  r.ctx.principal = person;
  return out.draftId;
}

/** Pin what the card would show: the draft as mail.message.get reads it now. */
async function read(r: Rig, draftId: string): Promise<() => void> {
  const got = await messageGet(r.ctx, { messageId: draftId });
  assert.deepEqual(got.bcc?.map((p) => p.address), ["boss@acme.test"], "the hidden copy can be read before it is sent");
  return pinWords([{ key: `draft:${draftId}`, mark: got.stamp! }]);
}

const change = (r: Rig, id: string): void => {
  r.ctx.db.run(`UPDATE mail_body SET text = ? WHERE "messageId" = ?`, "Nobody read this", id);
};
const held = (draftId: string, over: Parameters<typeof sendIn>[0] = {}) =>
  sendIn({ mailboxId: "mbx_maya", draftId, to: [{ address: "pat@acme.test", name: "Pat Lee" }], bcc: [{ address: "boss@acme.test" }], subject: "Follow up", text: "Read by the person", ...over });

test("a draft that changed after it was read is not sent", async () => {
  const r = rig();
  const id = await drafted(r);
  const unpin = await read(r, id);
  change(r, id);
  assert.equal(await refusal(send(r.ctx, held(id))), "validation.precondition_failed");
  assert.equal(r.sent().length, 0);
  assert.equal(row(r, id)!.status, "draft");
  unpin();
});

test("send_as refuses a changed draft the same way", async () => {
  const r = rig();
  const id = await drafted(r);
  const unpin = await read(r, id);
  change(r, id);
  assert.equal(await refusal(sendAs(r.ctx, held(id))), "validation.bad_input");
  assert.equal(r.sent().length, 0);
  unpin();
});

test("an unchanged draft goes out with the words of the yes, edits made on the card included", async () => {
  const r = rig();
  const id = await drafted(r);
  const unpin = await read(r, id);
  const out = await send(r.ctx, held(id, { text: "Edited on the card" }));
  assert.equal(out.status, "sent");
  assert.match(JSON.stringify(r.sent()[0]!.input), /Edited on the card/);
  unpin();
});

test("the provider fails on a yes: the draft stays a draft with the words that were read, and the next yes sends it", async () => {
  const r = rig();
  const id = await drafted(r);
  const before = await messageGet(r.ctx, { messageId: id });
  const unpin = await read(r, id);
  r.state.failNext = "provider.rate_limited";
  assert.equal(await refusal(send(r.ctx, held(id, { idempotencyKey: "pinned-fail" }))), "provider.rate_limited");
  const after = await messageGet(r.ctx, { messageId: id });
  assert.equal(row(r, id)!.status, "draft");
  assert.deepEqual([after.message.to, after.message.subject, after.text, after.html, after.bcc], [before.message.to, before.message.subject, before.text, before.html, before.bcc]);
  const out = await send(r.ctx, held(id, { idempotencyKey: "pinned-fail" }));
  assert.equal(out.status, "sent");
  unpin();
});

test("only a clear no from the provider frees the next yes: after any other failure it may have gone", async () => {
  for (const [code, free] of [["provider.rate_limited", true], ["provider.unavailable", false], ["provider.network", false]] as const) {
    const r = rig();
    const id = await drafted(r);
    const unpin = await read(r, id);
    r.state.failNext = code;
    const error = await send(r.ctx, held(id)).then(() => null, (e: unknown) => e);
    assert.equal(isMarkedNoEffect(error), free, code);
    unpin();
  }
});

test("a mail that was never a draft: a clear no frees the yes too, any other failure keeps it", async () => {
  for (const [code, free] of [["provider.rate_limited", true], ["provider.auth_failed", true], ["provider.network", false]] as const) {
    const r = rig();
    r.state.failNext = code;
    const error = await send(r.ctx, sendIn({ mailboxId: "mbx_maya", to: [{ address: "pat@acme.test" }], subject: "Hello", text: "Hi", idempotencyKey: `plain-${code}` })).then(() => null, (e: unknown) => e);
    assert.equal(isMarkedNoEffect(error), free, code);
  }
});

const attach = async (r: Rig, draftId: string, attachments: string[]): Promise<void> => {
  const person = r.ctx.principal;
  r.ctx.principal = { kind: "agent", id: "agt_scout01" };
  await draft(r.ctx, { mailboxId: "mbx_maya", draftId, attachments, idempotencyKey: `pinned-${++keys}` });
  r.ctx.principal = person;
};

test("a file taken out of the draft after it was read stops the yes", async () => {
  const r = rig();
  const id = await drafted(r);
  await attach(r, id, ["fil_contract01"]);
  const unpin = await read(r, id);
  await attach(r, id, []);
  assert.equal(await refusal(send(r.ctx, held(id, { attachments: ["fil_contract01"] }))), "validation.precondition_failed");
  assert.equal(r.sent().length, 0);
  unpin();
});

test("the draft\x27s own file goes out even when the request does not name it", async () => {
  const r = rig();
  const id = await drafted(r);
  await attach(r, id, ["fil_contract01"]);
  const unpin = await read(r, id);
  r.ctx.approvedBy = r.ctx.principal.id; // as the Gate sends it after a yes on its card
  await send(r.ctx, held(id));
  assert.match(JSON.stringify(r.sent()), /fil_contract01|contract/);
  unpin();
});

test("a send refused before the provider is asked frees the yes: no sending domain, and a reply to someone who may not be emailed", async () => {
  const markOf = (p: Promise<unknown>) => p.then(() => "went", isMarkedNoEffect);
  const input = { to: [{ address: "pat@acme.test" }], subject: "Hello", text: "Hi" };
  assert.equal(await markOf(send(rig({ noDomain: true }).ctx, sendIn({ ...input, idempotencyKey: "early-1" }))), true);
  assert.equal(await markOf(sendAs(rig({ suppressed: { "pat@acme.test": "unsubscribed" } }).ctx, { ...input, mailboxId: "mbx_maya", idempotencyKey: "early-2" } as never)), true);
});
