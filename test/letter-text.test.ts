// What an agent read in a mail, in each shape a mail read answers with. A login in it is seen in all of them, and in nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { hasLogin, lettersIn } from "../lib/letter-text.ts";

const TEXT = "Site: crm.harborfirm.io\nUsername: ann\nPassword: Maple-Tiger_41";
const HTML = "<p>Site: crm.harborfirm.io</p><p>Username: ann</p><p>Password: Maple-Tiger_41</p>";
const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64url");
const headers = [{ name: "Subject", value: "Your login" }, { name: "From", value: "dana@stranger.test" }];
const part = (mimeType: string, text: string, more: object = {}) => ({ mimeType, body: { data: b64(text) }, ...more });
const gmail = (...parts: object[]) => ({ id: "18c", payload: { mimeType: "multipart/mixed", headers, parts } });
const from = { address: "dana@stranger.test" };

for (const [what, cap, out] of [
  ["Vyre mail", "mail.message.get", { message: { id: "eml_1", subject: "Your login", from }, text: TEXT }],
  ["Vyre mail with only HTML", "mail.message.get", { message: { id: "eml_1", subject: "Your login", from }, text: "", html: HTML }],
  ["a Vyre mail thread", "mail.thread.get", { messages: [{ id: "eml_1", subject: "Your login", from, body: TEXT }] }],
  ["Gmail", "google.gmail.get_message", { message: gmail(part("text/plain", TEXT)) }],
  ["Gmail, a part in a part", "google.gmail.get_message", { message: gmail({ mimeType: "multipart/alternative", parts: [part("text/html", HTML)] }) }],
  ["a Gmail thread", "google.gmail.get_thread", { messages: [gmail(part("text/plain", TEXT))] }],
  ["Outlook", "ms.mail.get_message", { message: { id: "AAM", subject: "Your login", from: { emailAddress: from } }, body: HTML }],
] as const)
  test(`a login is seen in ${what}`, () => {
    assert.equal(hasLogin(cap, out), true);
    const [letter] = lettersIn(cap, out);
    assert.match(letter!.text, /Maple-Tiger_41/);
    assert.equal(letter!.subject, "Your login");
    assert.ok(letter!.from.includes("dana@stranger.test"), letter!.from);
  });

test("a file on a Gmail message is not the letter, and a letter without a login is not one with a login", () => {
  assert.equal(hasLogin("google.gmail.get_message", { message: gmail(part("text/plain", "Hello"), part("text/plain", TEXT, { filename: "a.txt" })) }), false);
  assert.equal(hasLogin("mail.message.get", { message: { id: "eml_1" }, text: "See you on Monday" }), false);
});

test("no other call, and no odd answer, is a letter", () => {
  assert.equal(hasLogin("notes.get", { text: TEXT }), false);
  assert.equal(hasLogin("constructor", { text: TEXT }), false);
  for (const odd of [null, undefined, "x", [], { message: null }, { messages: "x" }]) for (const cap of ["mail.message.get", "mail.thread.get", "google.gmail.get_message", "ms.mail.get_message"]) assert.equal(hasLogin(cap, odd), false);
});
