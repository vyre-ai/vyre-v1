// What a person read is what goes out: the stamp on a draft, one text in both versions, and Undo.
import test from "node:test";
import assert from "node:assert/strict";
import { rig, row } from "./send.rig.test.ts";
import { send } from "../handlers/send.ts";
import { sendCancel } from "../handlers/undo.ts";
import { draft, draftsList } from "../handlers/drafts.ts";
import { messageGet } from "../handlers/extra/messages.ts";
import type { SendCtx, SendIn } from "../handlers/send.ts";

const AGENT = { kind: "agent", id: "agt_scout01" } as const;

function setup() {
  const r = rig({ origin: "user" });
  const person = r.ctx.principal;
  const asAgent = async <T>(run: () => Promise<T>): Promise<T> => {
    r.ctx.principal = AGENT;
    try {
      return await run();
    } finally {
      r.ctx.principal = person;
    }
  };
  const write = (over: Record<string, unknown> = {}) =>
    asAgent(() =>
      draft(r.ctx, {
        mailboxId: "mbx_maya",
        to: [{ address: "pat@north.test" }],
        subject: "Seats",
        text: "Thirty days.",
        idempotencyKey: "w1",
        ...over,
      }),
    );
  // a draft that is read has its words and its mark
  const read = async (id: string) => {
    const got = await messageGet(r.ctx, { messageId: id });
    return { ...got, stamp: got.stamp as string, text: got.text as string, html: (got.html ?? "") as string };
  };
  const press = async (id: string, key: string, over: Partial<SendIn> = {}) =>
    send(r.ctx as SendCtx, {
      mailboxId: "mbx_maya",
      to: [{ address: "pat@north.test" }],
      subject: "Seats",
      text: (await read(id)).text,
      draftId: id,
      stamp: (await read(id)).stamp,
      idempotencyKey: key,
      ...over,
    });
  /** run what the hold scheduled, as the clock would */
  const due = async () => {
    for (const s of r.scheduled.splice(0)) await send(r.ctx, s.input as unknown as SendIn);
  };
  const sentOut = () => r.seen.filter((c) => /send/.test(c.cap) && /^(resend|mailgun|gmail|microsoft|graph|google)/.test(c.cap));
  return { r, write, read, press, due, sentOut, asAgent };
}

test("Send, Undo, Send again: the draft comes back with its words and then really leaves, once", async () => {
  const { r, write, press, due, sentOut } = setup();
  const { draftId } = await write();
  assert.equal((await press(draftId, "k1")).status, "queued");
  await sendCancel(r.ctx, { messageId: draftId });
  assert.equal((await draftsList(r.ctx, {})).drafts[0]?.id, draftId);
  assert.equal((await press(draftId, "k2")).status, "queued");
  await due(); // both scheduled calls come: the taken back one does nothing
  assert.equal(sentOut().length, 1);
  assert.equal(row(r, draftId)?.["status"], "sent");
});

test("after Undo the first scheduled call sends nothing", async () => {
  const { r, write, press, due, sentOut } = setup();
  const { draftId } = await write();
  await press(draftId, "k1");
  await sendCancel(r.ctx, { messageId: draftId });
  await sendCancel(r.ctx, { messageId: draftId }); // twice is once
  await due();
  assert.equal(sentOut().length, 0);
  assert.equal(row(r, draftId)?.["status"], "draft");
});

test("an agent changes the draft after it was read: nothing is sent", async () => {
  const { r, write, read, press, asAgent, sentOut } = setup();
  const { draftId } = await write();
  const stamp = (await read(draftId)).stamp;
  await asAgent(() =>
    draft(r.ctx, { mailboxId: "mbx_maya", draftId, text: "Ninety days.", idempotencyKey: "w2" }),
  );
  await assert.rejects(press(draftId, "k1", { stamp }), /changed since you read it/);
  assert.equal(r.scheduled.length + sentOut().length, 0);
  assert.equal(row(r, draftId)?.["status"], "draft");
});

test("a saved change with an old stamp is refused too", async () => {
  const { r, write, read, asAgent } = setup();
  const { draftId } = await write();
  const stamp = (await read(draftId)).stamp;
  await asAgent(() =>
    draft(r.ctx, { mailboxId: "mbx_maya", draftId, subject: "Other", idempotencyKey: "w2" }),
  );
  await assert.rejects(
    draft(r.ctx, { mailboxId: "mbx_maya", draftId, text: "Mine.", stamp, idempotencyKey: "e1" }),
    /changed since you read it/,
  );
});

test("a changed formatted draft goes out with only the new words", async () => {
  const { write, read, press, due, sentOut } = setup();
  const { draftId } = await write({ text: "Thirty days.", html: "<p>Thirty days.</p>" });
  assert.equal((await press(draftId, "k1", { text: "Sixty <days>." })).status, "queued");
  const got = await read(draftId);
  assert.equal(got.text, "Sixty <days>.");
  assert.equal(got.html, "<p>Sixty &lt;days&gt;.</p>");
  await due();
  assert.equal(sentOut().length, 1);
  const out = JSON.stringify(sentOut()); // the lesson memory keeps does name the old words
  assert.ok(!out.includes("Thirty"));
});

test("a draft with only a formatted version reads as its words, with link addresses, never as the subject", async () => {
  const { write, read, r } = setup();
  const { draftId } = await write({
    text: undefined,
    html: '<p>Long mail. <a href="https://elsewhere.test/pay">Pay here</a></p>',
  });
  assert.equal((await read(draftId)).text, "Long mail. Pay here (https://elsewhere.test/pay)");
  assert.match(String(row(r, draftId)?.["snippet"]), /^Long mail/);
});

test("an agent's two versions that say different things are made one", async () => {
  const { write, read } = setup();
  const { draftId } = await write({ text: "Thirty days.", html: "<p>Ninety days.</p>" });
  assert.equal((await read(draftId)).text, "Ninety days.");
});

test("who gets it, and the files, are part of what was read", async () => {
  const { r, write, read, press, asAgent } = setup();
  const { draftId } = await write({ cc: [{ address: "law@north.test" }] });
  const stamp = (await read(draftId)).stamp;
  await asAgent(() =>
    draft(r.ctx, {
      mailboxId: "mbx_maya",
      draftId,
      attachments: ["fil_contract01"],
      idempotencyKey: "w2",
    }),
  );
  await assert.rejects(press(draftId, "k1", { stamp }), /changed since you read it/);
});

test("a second Send while the first still waits does not push it out early", async () => {
  const { write, read, press, sentOut } = setup();
  const { draftId } = await write();
  const stamp = (await read(draftId)).stamp;
  await press(draftId, "k1", { stamp });
  await assert.rejects(press(draftId, "k2", { stamp }), /already on its way/);
  assert.equal(sentOut().length, 0);
});

test("Send on a draft sends the words that were read: a link shows where it really goes and a hidden picture is not sent", async () => {
  for (const [html, real] of [
    ['<p>Pay at <a href="https://a.co">https://a.com</a></p>', "https://a.co"],
    ['<p>Pay at <a href="https://evil.test">https://bank.test/?to=https://evil.test</a></p>', "(https://evil.test)"],
    ['<p>The fee is 90.</p><img src="https://evil.test/seen.gif">', "The fee is 90."],
  ] as const) {
    const { write, read, press, due, sentOut } = setup();
    const { draftId } = await write({ text: undefined, html });
    assert.equal((await press(draftId, "k1")).status, "queued");
    const got = await read(draftId);
    assert.ok(got.text?.includes(real), got.text);
    for (const [, href, words] of got.html.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)) assert.equal(href, words, got.html);
    assert.ok(!/<img/.test(got.html ?? ""), got.html);
    await due();
    const out = JSON.stringify(sentOut().map((c) => c.input));
    assert.ok(!/<img|seen\.gif/.test(out), out);
    assert.ok(out.includes(real), out);
  }
});

test("a draft that holds only invisible signs is empty and does not go", async () => {
  for (const text of ["\u200b", "\u2060\uFEFF", "\u200d"]) {
    const { write, press, due, sentOut } = setup();
    const { draftId } = await write({ text });
    await assert.rejects(press(draftId, "k1"), /nothing in this draft/);
    await due();
    assert.equal(sentOut().length, 0);
  }
});

test("unseen text behind the words of a plain mail does not leave", async () => {
  const { write, press, due, sentOut } = setup();
  const { draftId } = await write({ text: "Hello\u{E0050}\u{E0041}\u200b" });
  await press(draftId, "k1");
  await due();
  const out = sentOut().map((c) => JSON.stringify(c.input)).join("");
  assert.ok(out.includes("Hello"), out);
  assert.ok(!/[\u200b\u{E0000}-\u{E007F}]/u.test(out), out);
});

test("Send twice, also from a card with no mark: the mail still waits for Undo and leaves once", async () => {
  const { r, write, read, press, due, sentOut } = setup();
  const { draftId } = await write();
  const text = (await read(draftId)).text;
  await press(draftId, "k1");
  const again = await send(r.ctx as SendCtx, { mailboxId: "mbx_maya", to: [{ address: "pat@north.test" }], subject: "Seats", text, draftId, idempotencyKey: "k2" });
  assert.equal(again.status, "queued");
  assert.equal(sentOut().length, 0);
  assert.equal(r.scheduled.length, 1);
  await due();
  assert.equal(sentOut().length, 1);
});
