// The next signer gets their own mail, on a booted Space with a real mailbox under it (Google itself is a stand-in: test/support/fake-mail-providers.ts). The sender signs in to their mailbox, sends a document to
// two people in order, and the first one signs through the public page with no account: the second is mailed by the server, as the sender, and the link in that mail opens the document.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { bootMailWorld, setSignInApp, signInAs, unlockVault, until } from "./support/mail-world.ts";
import type { MailWorld } from "./support/mail-world.ts";
import { samplePdf } from "../modules/esign/fixtures/pdf.ts";

const CLIENT = { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" };
const SENDER = "olivia@gmail.test";
const LINK = /\/p\/sign\/[A-Za-z0-9_-]{43}\//;

const post = async (w: MailWorld, p: string, json: unknown): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${w.d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: r.status, text: await r.text() };
};
const sign = (w: MailWorld, link: string, name: string) =>
  post(w, `${link}sign`, { name, consent: true, signature: { kind: "typed", text: name } });

async function sendInOrder(w: MailWorld, name = "Lease.pdf"): Promise<{ envelopeId: string; links: { path: string }[]; emailed: string[] }> {
  const roots = (await w.owner.ok("files.tree")).roots as { key: string; folderId?: string }[];
  const made = await w.owner.ok("files.create", {
    folderId: roots.find((r) => r.folderId)?.folderId,
    name,
    mime: "application/pdf",
    content: { base64: Buffer.from(await samplePdf(1, "Lease")).toString("base64") },
  });
  return w.owner.ok("esign.send", {
    fileId: made.file.fileId,
    signers: [
      { name: "Andrea Lindahl", email: "andrea@northwind.example", order: 1 },
      { name: "Sam Okafor", email: "sam@northwind.example", order: 2 },
    ],
  });
}

test("the first signature mails the second signer from the sender's own mailbox, once, and the first signer sees nothing of it", async () => {
  const w = await bootMailWorld({ kind: "team", address: "https://fresh.example" });
  try {
    await unlockVault(w);
    w.fake.open("google", SENDER, []);
    await setSignInApp(w, "google", CLIENT);
    await signInAs(w, w.owner, "google", SENDER);
    // what the server mails by itself keeps to the sending hours of the company (8 to 20 when nobody chose any): at night the second signer is mailed in the morning, and this test would wait for that
    await w.owner.ok("settings.set_space", { key: "send.window", value: "any" });
    const mailsTo = (who: string) => w.fake.sent.filter((m) => m.to.some((t) => t.includes(who)));

    // a person's mail waits a few seconds so it can be undone, and this world's clock stands still until the test moves it
    const arrives = async (who: string) => {
      w.clock.t += 15_000;
      await until(async () => (mailsTo(who).length > 0 ? true : null), `the mail to ${who}`);
    };

    const sent = await sendInOrder(w);
    await arrives("andrea@");
    assert.equal(mailsTo("andrea@").length, 1, "the first signer is mailed");
    assert.equal(mailsTo("sam@").length, 0, "the second one waits");

    const first = await sign(w, sent.links[0]!.path, "Andrea Lindahl");
    assert.equal(first.status, 200, first.text);
    assert.deepEqual(JSON.parse(first.text), { data: { state: "signed", completed: false, copyAvailable: false } });

    await arrives("sam@");
    const mails = mailsTo("sam@");
    assert.equal(mails.length, 1, "the second signer is mailed by the server");
    assert.equal(mails[0]!.email, SENDER, "from the sender's own mailbox");
    const link = LINK.exec(mails[0]!.text)?.[0];
    assert.ok(link, mails[0]!.text);
    assert.notEqual(link, sent.links[1]!.path, "a link of its own");
    assert.equal((await sign(w, sent.links[0]!.path, "Andrea Lindahl")).status, 404);
    w.clock.t += 15_000;
    await arrives("sam@");
    assert.equal(mailsTo("sam@").length, 1, "never twice");

    const second = await sign(w, link, "Sam Okafor");
    assert.equal(JSON.parse(second.text).data?.completed, true, second.text);
    assert.equal((await w.owner.ok("esign.status", { envelopeId: sent.envelopeId })).status, "signed");
  } finally {
    await w.stop();
  }
});

/** Tonight at 22:00 in UTC, the hours a company has when nobody chose any: what the server mails by itself waits for 08:00. */
const HOUR = 3_600_000;
const tonight = (now: number): number => {
  const at = new Date(now).setUTCHours(22, 0, 0, 0);
  return at > now ? at : at + 24 * HOUR;
};

test("a request the sender cancels at night takes back the mail that waits for the morning; another request still goes out", async () => {
  const w = await bootMailWorld({ kind: "team", address: "https://fresh.example" });
  try {
    await unlockVault(w);
    w.fake.open("google", SENDER, []);
    await setSignInApp(w, "google", CLIENT);
    await signInAs(w, w.owner, "google", SENDER);
    const mailsToSam = () => w.fake.sent.filter((m) => m.to.some((t) => t.includes("sam@")));
    w.clock.t = tonight(w.clock.t);

    const dropped = await sendInOrder(w);
    const kept = await sendInOrder(w, "Second lease.pdf");
    for (const r of [dropped, kept]) {
      const first = await sign(w, r.links[0]!.path, "Andrea Lindahl");
      assert.equal(first.status, 200, first.text);
    }
    assert.equal(mailsToSam().length, 0, "at night nobody is mailed by the server");
    // the sender reads when Sam gets it, until it has left
    const samGetsIt = async (): Promise<number | undefined> =>
      (await w.owner.ok("esign.status", { envelopeId: kept.envelopeId })).signers[1].mailAt;
    assert.equal(new Date((await samGetsIt()) ?? 0).toISOString().slice(11, 16), "08:00");
    await w.owner.ok("esign.cancel", { envelopeId: dropped.envelopeId });

    w.clock.t += 10 * HOUR + 15 * 60_000;
    await until(async () => (mailsToSam().length > 0 ? true : null), "the morning mail to Sam");
    // nothing waits any more: a second mail to Sam would have left by now, or still be in the line
    const waiting = () => {
      const db = new DatabaseSync(w.d.paths.modules, { readOnly: true });
      try {
        return Number(db.prepare("SELECT COUNT(*) AS n FROM mail_message WHERE status = 'queued'").get()?.n);
      } finally {
        db.close();
      }
    };
    await until(async () => (waiting() === 0 ? true : null), "every waiting mail to have left");
    assert.equal(mailsToSam().length, 1, "one mail: the request that still runs");
    assert.equal(await samGetsIt(), undefined);
    const link = LINK.exec(mailsToSam()[0]!.text)?.[0];
    assert.ok(link, mailsToSam()[0]!.text);
    const second = await sign(w, link, "Sam Okafor");
    assert.equal(JSON.parse(second.text).data?.completed, true, second.text);
    assert.equal((await w.owner.ok("esign.status", { envelopeId: kept.envelopeId })).status, "signed");
  } finally {
    await w.stop();
  }
});

test("nobody can start that mail themselves: not the sender without the pass, not a visitor", async () => {
  const w = await bootMailWorld({ kind: "team", address: "https://fresh.example" });
  try {
    const sent = await sendInOrder(w);
    const mine = await w.owner.call("esign.invite_next", {
      envelopeId: sent.envelopeId,
      pass: "x".repeat(43),
      idempotencyKey: "guess-1",
    });
    assert.equal(mine.error?.code, "permission.no_grant", JSON.stringify(mine));
    const visitor = await post(w, "/v1/esign/invite_next", {
      envelopeId: sent.envelopeId,
      pass: "x".repeat(43),
      idempotencyKey: "guess-2",
    });
    assert.ok(visitor.status === 401 || visitor.status === 403, `${visitor.status} ${visitor.text}`);
    // no mailbox: the first signature still stands, and the sender hears whose turn it is
    const first = await sign(w, sent.links[0]!.path, "Andrea Lindahl");
    assert.equal(first.status, 200, first.text);
    assert.equal(w.fake.sent.length, 0);
    assert.match(JSON.stringify(await w.owner.ok("notifications.list")), /Sam Okafor/);
  } finally {
    await w.stop();
  }
});
