// A letter that carries another letter, or a file inside a forwarded one: the person\x27s assistant can get every file out of it. Real daemon, Google and Microsoft stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { ask, bootMailWorld, connectClaude, makeAgent, setSignInApp, signInAs, unlockVault, until } from "./support/mail-world.ts";
import { standIn } from "./memory-live-kit.ts";

const CLIENT = { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" };
const b64 = (s: string): string => Buffer.from(s).toString("base64url");
const words = (s: string) => ({ mimeType: "text/plain", body: { size: s.length, data: b64(s) } });
const head = (subject: string) => [{ name: "From", value: "sam@acme.test" }, { name: "Subject", value: subject }];

test("a forwarded letter: the files inside it come out and can be read", { timeout: 200_000 }, async (t) => {
  const w = await bootMailWorld({ kind: "personal", engineOpenSession: standIn });
  try {
    await unlockVault(w);
    const account = await connectClaude(w);
    await setSignInApp(w, "google", CLIENT);
    w.fake.open("google", "olivia@gmail.test", []);
    const box = await signInAs(w, w.owner, "google", "olivia@gmail.test");
    const inner = "the invoice words";
    w.fake.deliverWithFiles("olivia@gmail.test", {
      from: "sam@acme.test", subject: "Fwd: logins", text: "see attached",
      files: { eml: "From: dana@fox.test\r\nSubject: logins\r\n\r\ninside", pdf: inner },
      payload: {
        mimeType: "multipart/mixed", headers: head("Fwd: logins"),
        parts: [
          words("see attached"),
          { mimeType: "message/rfc822", filename: "logins.eml", body: { attachmentId: "eml", size: 60 },
            parts: [{ mimeType: "multipart/mixed", parts: [words("inside"), { mimeType: "text/plain", filename: "invoice.txt", body: { attachmentId: "pdf", size: inner.length } }] }] },
          { mimeType: "text/plain", filename: "small.txt", body: { size: 5, data: b64("small") } },
        ],
      },
    });
    await w.owner.ok("mail.sync_now", { mailboxId: box.mailboxId });
    const message = await until(async () => ((await w.owner.call("mail.message.list", { mailboxId: box.mailboxId })).data.messages ?? [])[0] ?? null, "the letter");
    const got = await w.owner.ok("mail.message.get", { messageId: message.id });
    t.diagnostic(JSON.stringify(got.attachments));
    const helper = await makeAgent(w.owner, "Helper", account);
    const seen = await ask(w, w.owner, helper, `TOOL mail_message_get ${JSON.stringify({ messageId: message.id })}`);
    t.diagnostic(seen.slice(0, 1500));
    for (const a of got.attachments) {
      const saved = await ask(w, w.owner, helper, `TOOL mail_attachment_save ${JSON.stringify({ messageId: message.id, attachmentId: a.attachmentId, idempotencyKey: `s-${a.attachmentId}` })}`);
      t.diagnostic(`${a.name} save: ${saved.slice(0, 600)}`);
      const fileId = /fil_[0-9A-Za-z]+/.exec(saved)?.[0];
      assert.ok(fileId, `${a.name} was saved`);
      assert.match(await ask(w, w.owner, helper, `TOOL files_read ${JSON.stringify({ fileId })}`), /TOOL RESULT ok/, a.name);
    }
    assert.deepEqual(got.attachments.map((a: { name: string }) => a.name).sort(), ["invoice.txt", "logins.eml", "small.txt"]);
  } finally {
    await w.stop();
  }
});

test("a new folder under her name takes both Word files, with a tool the read of the letter hands over", { timeout: 200_000 }, async (t) => {
  const w = await bootMailWorld({ kind: "team", engineOpenSession: standIn });
  try {
    await unlockVault(w);
    const account = await connectClaude(w);
    await setSignInApp(w, "google", CLIENT);
    w.fake.open("google", "olivia@gmail.test", []);
    const box = await signInAs(w, w.owner, "google", "olivia@gmail.test");
    const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    w.fake.deliverWithFiles("olivia@gmail.test", {
      from: "sabra@scout.test", subject: "Call script", text: "attached",
      files: { a: "script", b: "notes" },
      payload: { mimeType: "multipart/mixed", headers: head("Call script"), parts: [words("attached"),
        { mimeType: mime, filename: "Call script.docx", body: { attachmentId: "a", size: 6 } },
        { mimeType: mime, filename: "Notes.docx", body: { attachmentId: "b", size: 5 } }] },
    });
    await w.owner.ok("mail.sync_now", { mailboxId: box.mailboxId });
    const message = await until(async () => ((await w.owner.call("mail.message.list", { mailboxId: box.mailboxId })).data.messages ?? [])[0] ?? null, "the letter");
    const helper = await makeAgent(w.owner, "Helper", account);
    const say = async (tool: string, input: unknown) => { const r = await ask(w, w.owner, helper, `TOOL ${tool} ${JSON.stringify(input)}`); t.diagnostic(`${tool} ${JSON.stringify(input)} => ${r.slice(0, 900)}`); return r; };
    const list = await say("files_list", { section: "personal" });
    const root = /fld_[0-9A-Za-z]+/.exec(list)?.[0];
    const made = await say("files_folder_create", { parentId: root, name: "Sabra", idempotencyKey: "sabra" });
    const folderId = /"folderId":"(fld_[0-9A-Za-z]+)"/.exec(made)?.[1];
    const read = await say("mail_message_get", { messageId: message.id });
    const ids = [...read.matchAll(/"attachmentId":"(att_\d+)"/g)].map((m) => m[1]);
    assert.match(read, /call mail_attachment_save/, "the read hands over the tool that saves them");
    assert.equal(ids.length, 2, "the read names each file the way the save asks for it");
    for (const id of ids) await say("mail_attachment_save", { messageId: message.id, attachmentId: id, folderId, idempotencyKey: `k-${id}` });
    const inside = await say("files_list", { folder: folderId });
    assert.match(inside, /Call script\.docx/);
    assert.match(inside, /Notes\.docx/);
  } finally {
    await w.stop();
  }
});
