// esign: a signing mail that still waits is taken back when its link stops working (handlers/waiting.ts): one test for each way that happens, and that a mail that has left, or a taking back that fails, stops nothing.
// @reads /modules/esign/migrations/0006_esign_waiting_mail.sql

import test from "node:test";
import assert from "node:assert/strict";
import { FILE, dana, harness, withSeal } from "../fixtures/db.ts";
import type { Caller, Harness } from "../fixtures/db.ts";
import { samplePdf } from "../fixtures/pdf.ts";
import { setTakeBack } from "../handlers/waiting.ts";
import { periodic } from "../impl.ts";

const HOST: Caller = { id: "svc_host", kind: "service" };
const V = { ip: "203.0.113.9", ua: "Mozilla/5.0 Test" };
const HOUR = 3_600_000;
const PEOPLE = [
  { name: "Andrea Lindahl", email: "andrea@northwind.example", order: 1 },
  { name: "Mia Tan", email: "mia@northwind.example", order: 1 },
];
type Any = Record<string, any>; // standard-ok: a test reads the untyped answers of the module, as a client would

interface World {
  h: Harness;
  /** the mails taken back, and as whom */
  back: string[][];
  mails: Any[];
  out: Any;
}
/** Sent to two people who may sign at once: both mails (eml_1, eml_2) wait for ten hours. */
async function waiting(who: Caller = dana): Promise<World> {
  const h = harness({ builtIn: { pdf: await samplePdf(1) } });
  await withSeal(h);
  const back: string[][] = [];
  const mails: Any[] = [];
  h.callee("comms.senders.list", () => ({ senders: [{ id: "mbx_dana", scope: "own", usable: true }] }));
  h.callee("mail.send", (i: Any) => {
    mails.push(i);
    return { status: "queued", messageId: `eml_${mails.length}`, holdUntil: h.ctxFor(null, HOST).now() + 10 * HOUR };
  });
  setTakeBack(async (id, by) => {
    back.push([id, by]);
  });
  const out = await h.call("esign.send", { fileId: FILE, signers: PEOPLE, idempotencyKey: "k1234567" }, who);
  assert.equal(mails.length, 2);
  assert.deepEqual(back, []);
  return { h, back, mails, out };
}
const tokenOf = (url: string): string => /\/p\/sign\/([A-Za-z0-9_-]{43})\//.exec(url)?.[1] as string;
const act = (w: World, i: number, op: string, body: Any): Promise<Any> =>
  w.h.call("esign.signer_act", { token: tokenOf(w.out.links[i].url), visitor: V, op, body }, HOST, false);
const cancel = (w: World): Promise<Any> =>
  w.h.call("esign.cancel", { envelopeId: w.out.envelopeId, idempotencyKey: "c1234567" }, dana);
const BOTH = [
  ["eml_1", "usr_dana"],
  ["eml_2", "usr_dana"],
];

test("cancelled: every mail that waits is taken back, as the sender, once", async () => {
  const w = await waiting();
  await cancel(w);
  await cancel(w);
  assert.deepEqual(w.back, BOTH);
});

test("declined by one: the others are not mailed any more", async () => {
  const w = await waiting();
  await act(w, 0, "decline", { reason: "No" });
  assert.deepEqual(w.back, BOTH);
});

test("run out: the clock takes them back", async () => {
  const w = await waiting();
  w.h.sqlite.exec("UPDATE esign_envelope SET expires_at = 1");
  await periodic["esign.expire_due"].run(w.h.ctxFor(null, HOST));
  assert.deepEqual(w.back, BOTH);
});

test("signed with the link the sender copied: only that person's mail is taken back", async () => {
  const w = await waiting();
  await act(w, 0, "sign", { name: "Andrea Lindahl", consent: true, signature: { kind: "typed", text: "Andrea" } });
  assert.deepEqual(w.back, [["eml_1", "usr_dana"]]);
});

test("a reminder takes back the mail with the old link, and its own mail waits in its place", async () => {
  const w = await waiting();
  await w.h.call("esign.remind", { envelopeId: w.out.envelopeId, signer: 0, idempotencyKey: "r1234567" }, dana);
  assert.deepEqual(w.back, [["eml_1", "usr_dana"]]);
  await cancel(w);
  assert.deepEqual(w.back.slice(1).map(([id]) => id).sort(), ["eml_2", "eml_3"]);
});

test("sent by an agent for a person: taken back as that person", async () => {
  const w = await waiting({ id: "agt_clerk", kind: "agent", actingFor: "usr_dana" });
  await cancel(w);
  assert.deepEqual(w.back, BOTH);
});

test("a mail that has left is left alone, and a taking back that fails does not stop the cancel", async () => {
  const late = await waiting();
  late.h.advance(10 * HOUR);
  await cancel(late);
  assert.deepEqual(late.back, []);

  const w = await waiting();
  setTakeBack(async () => {
    throw new Error("It has already gone out, so it cannot be undone.");
  });
  assert.deepEqual(await cancel(w), { cancelled: true });
});

test("cancelled while the mail is being made: it is taken back at once", async () => {
  const w = await waiting();
  w.h.callee("mail.send", () => {
    w.h.sqlite.exec("UPDATE esign_envelope SET status = 'cancelled'");
    return { status: "queued", messageId: "eml_9", holdUntil: w.h.ctxFor(null, HOST).now() + HOUR };
  });
  await w.h.call("esign.remind", { envelopeId: w.out.envelopeId, signer: 0, idempotencyKey: "r1234567" }, dana);
  assert.deepEqual(w.back.at(-1), ["eml_9", "usr_dana"]);
});

test("the sender reads when each waiting mail leaves, until it has left, was taken back, or the person opened the document", async () => {
  const w = await waiting();
  const times = async (): Promise<unknown[]> =>
    (await w.h.call("esign.status", { envelopeId: w.out.envelopeId }, dana)).signers.map((s: Any) => s.mailAt);
  const at = w.h.ctxFor(null, HOST).now() + 10 * HOUR;
  assert.deepEqual(await times(), [at, at]);
  await w.h.call("esign.signer_view", { token: tokenOf(w.out.links[0].url), visitor: V }, HOST, false);
  assert.deepEqual(await times(), [undefined, at]);
  w.h.advance(10 * HOUR);
  assert.deepEqual(await times(), [undefined, undefined]);

  const c = await waiting();
  await cancel(c);
  const after = await c.h.call("esign.status", { envelopeId: c.out.envelopeId }, dana);
  assert.deepEqual(after.signers.map((s: Any) => s.mailAt), [undefined, undefined]);
});
