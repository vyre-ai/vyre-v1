// esign: the next signer is mailed when it is their turn (handlers/turn.ts). One test for each condition the mail stands on: the people the sender agreed to, everything checked again just before,
// only the sender's own mailbox, once, nothing the earlier signer typed, and nothing about the next person for the earlier signer.
// @reads /modules/esign/migrations/0005_esign_turn.sql

import test from "node:test";
import assert from "node:assert/strict";
import { FILE, dana, harness, refused, withSeal } from "../fixtures/db.ts";
import type { Caller, Harness } from "../fixtures/db.ts";
import { samplePdf } from "../fixtures/pdf.ts";
import { periodic } from "../impl.ts";

const HOST: Caller = { id: "svc_host", kind: "service" };
const V = { ip: "203.0.113.9", ua: "Mozilla/5.0 Test" };
const ANDREA = { name: "Andrea Lindahl", email: "andrea@northwind.example", order: 1 };
const SAM = { name: "Sam Okafor", email: "sam@northwind.example", order: 2 };
type Any = Record<string, any>; // standard-ok: a test reads the untyped answers of the module, as a client would
interface Next {
  envelopeId: string;
  person: string;
  pass: string;
}

interface World {
  h: Harness;
  mails: Any[];
  /** what the mail module answers; a test may throw from it */
  answer: { of: (i: Any) => unknown };
  senders: { list: Any[] };
  sender: { status: string };
}
async function world(base?: null): Promise<World> {
  const h = harness({ builtIn: { pdf: await samplePdf(1) }, ...(base === null ? { base } : {}) });
  await withSeal(h);
  const w: World = {
    h,
    mails: [],
    answer: { of: () => ({ status: "queued" }) },
    senders: {
      list: [
        { id: "mbx_dana", scope: "own", usable: true },
        { id: "mbx_other", scope: "own", usable: false },
      ],
    },
    sender: { status: "active" },
  };
  h.callee("comms.senders.list", () => ({ senders: w.senders.list }));
  h.callee("access.principals.get", () => ({ principal: { name: "Ilian Ibarra", status: w.sender.status } }));
  h.callee("mail.send", (i: Any) => {
    const out = w.answer.of(i);
    w.mails.push(i);
    return out;
  });
  return w;
}
const tokenOf = (url: string): string => /\/p\/sign\/([A-Za-z0-9_-]{43})\//.exec(url)?.[1] as string;
const linkIn = (mail: Any): string => tokenOf(String(mail.vars.sign_link));
const send = (w: World, signers: unknown[] = [ANDREA, SAM], extra: Any = {}): Promise<Any> =>
  w.h.call("esign.send", { fileId: FILE, signers, idempotencyKey: `k${Math.random()}`, ...extra }, dana);
const act = (w: World, token: string, op: string, body: Any = {}): Promise<Any> =>
  w.h.call("esign.signer_act", { token, visitor: V, op, body }, HOST, false);
const signed = (name = "Andrea Lindahl") => ({ name, consent: true, signature: { kind: "typed", text: "Andrea" } });
const sign = async (w: World, token: string, name?: string): Promise<{ next?: Next } & Any> =>
  (await act(w, token, "sign", signed(name))).result;
const invite = (w: World, n: Next, who: Caller = dana): Promise<Any> =>
  w.h.call("esign.invite_next", { envelopeId: n.envelopeId, pass: n.pass, idempotencyKey: `n${Math.random()}` }, who);
const opens = (w: World, token: string): Promise<boolean> =>
  w.h.call("esign.signer_view", { token, visitor: V }, HOST, false).then(
    () => true,
    () => false,
  );
const told = (w: World): string[] =>
  w.h
    .callsTo("notifications.send")
    .filter((c) => c.input.kind === "unblock.requested")
    .map((c) => {
      assert.equal(c.input.to, "usr_dana");
      return String(c.input.title);
    });
/** Sent to two people, the first has signed: the pass the host now holds, and only the mails from here on. */
async function firstSigned(w: World, signers?: unknown[], name?: string): Promise<Next> {
  const out = await send(w, signers);
  const { next } = await sign(w, tokenOf(out.links[0].url), name);
  assert.ok(next, "the host is told that the next person's turn has come");
  w.mails.length = 0;
  return next;
}
const nobody = (w: World, why: RegExp): void => {
  assert.equal(w.mails.length, 0, "no mail went out");
  assert.equal(told(w).length, 1, "the sender is told once");
  assert.match(told(w)[0] as string, why);
};

test("when the first person has signed, the next one gets their own link from the sender's mailbox, and the link the sender copied still works", async () => {
  const w = await world();
  const out = await send(w, [ANDREA, SAM], { message: "Please sign by Friday." });
  assert.equal(w.mails.length, 1);
  const { next } = await sign(w, tokenOf(out.links[0].url));
  assert.deepEqual([next?.envelopeId, next?.person], [out.envelopeId, "usr_dana"]);
  assert.deepEqual(await invite(w, next as Next), { mailed: 1 });
  assert.equal(w.mails.length, 2);
  const mail = w.mails[1] as Any;
  assert.deepEqual(mail.to, [{ address: SAM.email }]);
  assert.equal(mail.mailboxId, "mbx_dana");
  assert.equal(mail.vars.message, "Please sign by Friday.");
  assert.notEqual(linkIn(mail), tokenOf(out.links[1].url));
  assert.equal(await opens(w, linkIn(mail)), true, "the mailed link");
  assert.equal(await opens(w, tokenOf(out.links[1].url)), true, "the link the sender copied");
  assert.equal(told(w).length, 0, "nothing for the sender to do");
  for (const row of [...w.h.rows("esign_vsigner"), ...w.h.rows("esign_envelope")])
    for (const v of Object.values(row))
      if (typeof v === "string") assert.ok(!v.includes(linkIn(mail)) && !v.includes((next as Next).pass), "in the clear");
});

test("two people in the first step: the turn passes only when both have signed; three steps pass one at a time", async () => {
  const w = await world();
  const out = await send(w, [ANDREA, { name: "Mia Tan", email: "mia@northwind.example", order: 1 }, SAM, { name: "Lee Fox", email: "lee@northwind.example", order: 3 }]);
  const [a, m] = out.links.map((l: Any) => tokenOf(l.url)) as [string, string];
  assert.equal((await sign(w, a)).next, undefined, "Mia has not signed");
  w.mails.length = 0;
  await invite(w, (await sign(w, m)).next as Next);
  assert.deepEqual(w.mails.map((x) => x.to[0].address), [SAM.email]);
  await invite(w, (await sign(w, linkIn(w.mails[0] as Any))).next as Next);
  assert.deepEqual(w.mails.map((x) => x.to[0].address), [SAM.email, "lee@northwind.example"]);
});

test("condition 1: a name, an address, an order, the words or the document that is not what the sender agreed to stops the mail", async () => {
  for (const change of [
    "UPDATE esign_vsigner SET name = 'Eve' WHERE idx = 1",
    "UPDATE esign_vsigner SET email = 'eve@else.example' WHERE idx = 1",
    "UPDATE esign_vsigner SET order_no = 3 WHERE idx = 1",
    "UPDATE esign_envelope SET title = 'Another title'",
    "UPDATE esign_envelope SET message = 'Another message'",
    "UPDATE esign_doc SET sent = x'25504446'",
    "UPDATE esign_envelope SET agreed_sha256 = NULL",
  ]) {
    const w = await world();
    const next = await firstSigned(w);
    w.h.sqlite.exec(change);
    assert.deepEqual(await invite(w, next), { mailed: 0 }, change);
    nobody(w, /changed after you sent it/);
  }
});

test("condition 2: a document that was cancelled, declined or ran out in between mails nobody", async () => {
  for (const end of ["cancel", "expire"]) {
    const w = await world();
    const next = await firstSigned(w);
    if (end === "cancel") await w.h.call("esign.cancel", { envelopeId: next.envelopeId, idempotencyKey: "c1234567" }, dana);
    else w.h.advance(31 * 86_400_000);
    assert.deepEqual(await invite(w, next), { mailed: 0 }, end);
    assert.equal(w.mails.length, 0, end);
  }
  const w = await world();
  const out = await send(w, [ANDREA, SAM, { name: "Lee Fox", email: "lee@northwind.example", order: 2 }]);
  const { next } = await sign(w, tokenOf(out.links[0].url));
  await act(w, tokenOf(out.links[1].url), "decline", { reason: "no" });
  w.mails.length = 0;
  assert.deepEqual(await invite(w, next as Next), { mailed: 0 });
  assert.equal(w.mails.length, 0);
});

test("condition 2: what changes while the mail is being made still stops it", async () => {
  for (const change of [
    "UPDATE esign_envelope SET status = 'cancelled'",
    "UPDATE esign_vsigner SET status = 'viewed' WHERE idx = 0",
    "UPDATE esign_vsigner SET mail_hash = NULL WHERE idx = 1",
  ]) {
    const w = await world();
    const next = await firstSigned(w);
    // the mailbox is the last thing asked about before the mail
    w.h.callee("comms.senders.list", () => {
      w.h.sqlite.exec(change);
      return { senders: w.senders.list };
    });
    assert.deepEqual(await invite(w, next), { mailed: 0 }, change);
    assert.equal(w.mails.length, 0, change);
  }
});

test("condition 2: a sender who no longer works here sends nothing, also when the host calls for them", async () => {
  for (const status of ["suspended", "removed"]) {
    const w = await world();
    const next = await firstSigned(w);
    w.sender.status = status;
    assert.deepEqual(await invite(w, next), { mailed: 0 });
    nobody(w, /could not be emailed/);
  }
  const w = await world();
  const next = await firstSigned(w);
  assert.deepEqual(await invite(w, next, HOST), { mailed: 0 }, "the host has no right to send of its own");
  nobody(w, /could not be emailed/);
});

test("condition 3: only the mailbox the first mail left from; when it is gone no other is used", async () => {
  for (const list of [
    [{ id: "mbx_new", scope: "space", usable: true }],
    [
      { id: "mbx_dana", scope: "own", usable: false },
      { id: "mbx_new", scope: "space", usable: true },
    ],
  ]) {
    const w = await world();
    const next = await firstSigned(w);
    w.senders.list = list;
    assert.deepEqual(await invite(w, next), { mailed: 0 });
    nobody(w, /could not be emailed/);
  }
});

test("condition 4: a pass works once, also when it arrives twice at the same moment", async () => {
  const w = await world();
  const next = await firstSigned(w);
  const both = await Promise.allSettled([invite(w, next), invite(w, next)]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  await refused(invite(w, next), "permission.no_grant");
  assert.equal(w.mails.length, 1);
});

test("condition 4: a mail that may or may not have gone out is never sent again; the sender is told and can remind", async () => {
  for (const of of [
    () => {
      throw new Error("the line dropped");
    },
    () => ({ status: "held" }),
  ]) {
    const w = await world();
    const next = await firstSigned(w);
    w.answer.of = of;
    assert.deepEqual(await invite(w, next), { mailed: 0 });
    assert.equal(w.h.callsTo("mail.send").length, 2, "Andrea's and one try for Sam");
    assert.equal(told(w).length, 1);
    assert.match(told(w)[0] as string, /may not have reached Sam Okafor/);
    const link = tokenOf(String(w.h.callsTo("mail.send")[1]!.input.vars.sign_link));
    assert.equal(await opens(w, link), true, "the mail may have arrived, so its link opens");
    w.h.advance(3_600_000);
    await periodic["esign.turns_due"].run(w.h.ctxFor(null, HOST));
    assert.equal(w.h.callsTo("mail.send").length, 2);
    assert.equal(told(w).length, 1);
  }
});

test("condition 4: a turn lost in a restart is told to the sender after ten minutes, once, and the late pass is dead", async () => {
  const w = await world();
  const next = await firstSigned(w);
  const minute = () => periodic["esign.turns_due"].run(w.h.ctxFor(null, HOST));
  await minute();
  assert.equal(told(w).length, 0, "too early");
  w.h.advance(10 * 60_000 + 1);
  await minute();
  await minute();
  nobody(w, /may not have reached Sam Okafor/);
  await refused(invite(w, next), "permission.no_grant");
  assert.equal(w.mails.length, 0);
});

test("a sender who reminds the next person first: no second mail", async () => {
  const w = await world();
  const next = await firstSigned(w);
  await w.h.call("esign.remind", { envelopeId: next.envelopeId, signer: 1, idempotencyKey: "r1234567" }, dana);
  assert.equal(w.mails.length, 1);
  assert.deepEqual(await invite(w, next), { mailed: 0 });
  assert.equal(w.mails.length, 1);
  assert.equal(told(w).length, 0);
});

test("condition 5: nothing the first signer typed is in the next person's mail", async () => {
  const w = await world();
  const next = await firstSigned(w, undefined, "Visit evil.example now");
  await invite(w, next);
  assert.equal(w.mails.length, 1);
  assert.doesNotMatch(JSON.stringify(w.mails), /evil|Visit/);
  assert.equal(w.mails[0]?.vars.signer_name, "Sam Okafor");
  assert.equal(w.mails[0]?.vars.sender_name, "Ilian Ibarra");
});

test("condition 6: what goes back for the first signer names nobody, and only the host or the sender with the pass can start the mail", async () => {
  const w = await world();
  const out = await send(w);
  const result = await sign(w, tokenOf(out.links[0].url));
  const next = result.next as Next;
  assert.doesNotMatch(JSON.stringify(result), /sam|northwind|p\/sign/i);
  await refused(invite(w, { ...next, pass: "x".repeat(43) }), "permission.no_grant");
  await refused(invite(w, next, { id: "usr_eve" }), "permission.no_grant");
  await refused(invite(w, next, { id: "agt_helper", kind: "agent", actingFor: "usr_dana" }), "permission.no_grant");
  await refused(invite(w, next, { id: "usr_dana", actingFor: "usr_eve" }), "permission.no_grant");
  w.mails.length = 0;
  assert.deepEqual(await invite(w, next), { mailed: 1 }, "a refused try does not use the pass up");
});

test("only the server takes a signature: a call past the signing page is refused, whoever makes it, and the turn still passes after it", async () => {
  const w = await world();
  const token = tokenOf((await send(w)).links[0].url);
  for (const who of [dana, { id: "usr_eve" }, { id: "agt_helper", kind: "agent", actingFor: "usr_dana" }, { id: "svc_other", kind: "service" }] as Caller[])
    await refused(w.h.call("esign.signer_act", { token, visitor: V, op: "sign", body: signed() }, who, false), "permission.no_grant");
  const { next } = await sign(w, token);
  assert.deepEqual(await invite(w, next as Next), { mailed: 1 });
});

test("both links of a person stop with a reminder, a cancel, a decline, a signature and at the end of the time", async () => {
  const ready = async (): Promise<{ w: World; id: string; links: string[] }> => {
    const w = await world();
    const out = await send(w, [ANDREA, SAM, { name: "Lee Fox", email: "lee@northwind.example", order: 2 }]);
    const { next } = await sign(w, tokenOf(out.links[0].url));
    w.mails.length = 0;
    await invite(w, next as Next);
    assert.equal(w.mails.length, 2, "both people of the step");
    const links = [tokenOf(out.links[1].url), linkIn(w.mails[0] as Any)];
    for (const l of links) assert.equal(await opens(w, l), true);
    return { w, id: out.envelopeId, links };
  };
  const ends: Record<string, (x: Awaited<ReturnType<typeof ready>>) => Promise<unknown>> = {
    remind: ({ w, id }) => w.h.call("esign.remind", { envelopeId: id, signer: 1, idempotencyKey: "r1234567" }, dana),
    cancel: ({ w, id }) => w.h.call("esign.cancel", { envelopeId: id, idempotencyKey: "c1234567" }, dana),
    decline: ({ w, links }) => act(w, links[1] as string, "decline"),
    sign: ({ w, links }) => sign(w, links[1] as string),
    time: async ({ w }) => {
      w.h.advance(31 * 86_400_000);
      await periodic["esign.expire_due"].run(w.h.ctxFor(null, HOST));
    },
  };
  for (const [how, end] of Object.entries(ends)) {
    const x = await ready();
    await end(x);
    for (const l of x.links) assert.equal(await opens(x.w, l), false, how);
    const row = x.w.h.rows("esign_vsigner").find((r) => r.idx === 1) as Any;
    if (how !== "sign") assert.equal(row.mail_hash, null, `${how} leaves the mailed link's mark`);
  }
});

test("a next person with no email, and a Space with no mailbox or no address: the sender is told whose turn it is", async () => {
  const w = await world();
  const next = await firstSigned(w, [ANDREA, { name: "Sam Okafor", order: 2 }]);
  assert.deepEqual(await invite(w, next), { mailed: 0 });
  nobody(w, /Sam Okafor's turn to sign Retainer/);
  const none = await world();
  none.senders.list = [];
  const n2 = await firstSigned(none);
  none.senders.list = [{ id: "mbx_new", scope: "space", usable: true }];
  assert.deepEqual(await invite(none, n2), { mailed: 0 });
  nobody(none, /Sam Okafor/);
});

test("a first signer without an email still leaves the mailbox for the next one", async () => {
  const w = await world();
  const next = await firstSigned(w, [{ name: "Andrea Lindahl", order: 1 }, SAM]);
  assert.deepEqual(await invite(w, next), { mailed: 1 });
  assert.equal(w.mails[0]?.mailboxId, "mbx_dana");
});
