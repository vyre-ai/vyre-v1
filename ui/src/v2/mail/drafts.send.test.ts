// A live Space: the drafted reply is read before it can be sent, and what the person changes is what goes out.
import assert from "node:assert/strict";
import test from "node:test";
import { wordsOf } from "../../../../lib/clean-mail.ts";
import { maps } from "./live.ts";
import type { MailOverview } from "./queries.ts";

type Calls = Array<{ cap: string; input: { text?: string } }>;
function server(over: Record<string, unknown> = {}) {
  const calls: Calls = [];
  const answers: Record<string, unknown> = {
    "mail.drafts.list": { drafts: [{ id: "msg_1", mailboxId: "box_2", subject: "Re: Seats", snippet: "Thirty da", to: [{ address: "dana@example.test" }] }] },
    "mail.message.get": { text: "Thirty days works for us." },
    "mail.draft": { ok: true },
    ...over,
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input: input as { text?: string } });
    const a = answers[cap];
    if (a instanceof Error) throw a;
    return a;
  };
  return { calls, call };
}
const rows = { rows: [{ contactId: "con_1", name: "Dana Kim", address: "dana@example.test", draftReady: true }] };
const overview = async (call: (c: string, i: unknown) => Promise<unknown>): Promise<MailOverview["needs"][number]> => ((await maps.get!["mail.overview"]!.out!(rows, {}, undefined, call)) as MailOverview).needs[0]!;

test("a row with a drafted reply shows the draft itself, from its own inbox", async () => {
  const s = server();
  const n = await overview(s.call);
  assert.equal(n.draft, "Thirty days works for us.");
  assert.equal(n.subj, "Re: Seats");
  assert.equal(n.send!.mailboxId, "box_2");
  assert.equal(n.send!.draftId, "msg_1");
});

test("a draft that cannot be read leaves the row with no words to send", async () => {
  const n = await overview(server({ "mail.drafts.list": new Error("no") }).call);
  assert.equal(n.draft, "");
});

const full = {
  message: { subject: "Re: Seats", from: { address: "me@firm.test" }, to: [{ address: "dana@example.test" }, { address: "boss@example.test" }], cc: [{ address: "law@example.test" }] },
  bcc: [{ address: "file@firm.test" }], attachments: [{ name: "seats.pdf", fileId: "fil_1" }], text: "Thirty days works for us.", stamp: "st_1",
};
type Out = { draftId?: string; stamp?: string; text?: string; to?: { address: string }[]; cc?: { address: string }[]; bcc?: { address: string }[] };
const sendInput = (input: unknown): Out => maps.act!["mail.send"]!.input!(input, server().call) as Out;

test("Send goes to everybody shown, hands back the mark of what was read, and carries words only when the person changed them", async () => {
  const n = await overview(server({ "mail.message.get": full }).call);
  assert.deepEqual(n.send!.head, { from: "me@firm.test", to: ["dana@example.test", "boss@example.test"], cc: ["law@example.test"], bcc: ["file@firm.test"], files: ["seats.pdf"] });
  const input = { send: n.send, subject: n.subj, body: n.draft, to: "Dana Kim", key: "k1" };
  const as = sendInput(input);
  assert.equal(as.draftId, "msg_1");
  assert.equal(as.stamp, "st_1");
  assert.equal(as.text, "Thirty days works for us.");
  assert.deepEqual(as.attachments, ["fil_1"]);
  assert.deepEqual(as.to!.map((p) => p.address), ["dana@example.test", "boss@example.test"]);
  assert.deepEqual(as.cc, [{ address: "law@example.test" }]);
  assert.deepEqual(as.bcc, [{ address: "file@firm.test" }]);
  assert.equal(sendInput({ ...input, body: "Sixty days." }).text, "Sixty days.");
});

test("a draft with only a formatted version shows what it says, never its subject or preview", async () => {
  const n = await overview(server({ "mail.message.get": { html: "<p>Sixty seats, from March.</p>" } }).call);
  assert.equal(n.draft, "Sixty seats, from March.");
  const none = await overview(server({ "mail.message.get": {} }).call);
  assert.equal(none.draft, "");
});

test("a formatted draft is read the way the server reads it, so what is shown and sent back is the same", async () => {
  const html = '<p>Sign <a href="https://pay.example.test/x">here</a>.</p>';
  const n = await overview(server({ "mail.message.get": { html, stamp: "st_2" } }).call);
  assert.equal(n.draft, wordsOf(html));
  assert.match(n.draft, /pay\.example\.test/);
  assert.equal(sendInput({ send: n.send, subject: n.subj, body: n.draft, to: "Dana Kim", key: "k2" }).text, wordsOf(html));
});
