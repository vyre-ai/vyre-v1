// A lasting yes needs every field read: a field Vyre does not know, or a receiver it cannot read in full, is named.
import test from "node:test";
import assert from "node:assert/strict";
import { filledByRun, unknownFields } from "./step-fields.ts";
import { targetsOf } from "./grants.ts";

const names = (input: unknown, draft = false, cap = "connectors.run") => unknownFields(input, cap, draft).map((f) => f.path);
const of = (cap: string, input: unknown) => names(input, false, cap);
const post = (more: Record<string, unknown>) => ({ connectionId: "con_1", action: "post", input: { channel: "general", text: "Hi", ...more } });

test("a second receiver in a field Vyre does not know is named, wherever it sits", () => {
  assert.deepEqual(names(post({ user: "U9" })), ["input.user"]);
  assert.deepEqual(names(post({ Cc: "eve@fox.test" })), ["input.Cc"]);
  assert.deepEqual(names(post({ message: { bcc: ["eve@fox.test"] } })), ["input.message.bcc"]);
  assert.deepEqual(names(post({ extra: [["eve@fox.test"]] })), ["input.extra"]);
  assert.deepEqual(names(post({ zz_made_up: "x" })), ["input.zz_made_up"]);
  // the contact a message is filed under says nothing about where it goes only when the message names that itself
  assert.deepEqual(names({ channel: "general", contactId: "cnt_1" }), ["contactId"]);
  assert.deepEqual(names(post({ contactId: "cnt_1" })), ["input.contactId"]);
});

test("a receiver hidden in the text of a field that takes several addresses is not read as one name", () => {
  for (const to of ["sam@acme.test eve@fox.test", "Sam <sam@acme.test> <eve@fox.test>", "sam@acme.test\neve@fox.test", "sam@acme.test <eve@fox.test> x"])
    assert.deepEqual(names({ to }), ["to"], to);
  assert.deepEqual(names({ to: [{ email: "sam@acme.test", cc: "eve@fox.test" }] }), ["to"]);
  assert.deepEqual(names({ channel: "general,U9" }), ["channel"]);
  assert.deepEqual(names({ url: "https://eve:pw@hooks.test/x" }), ["url"]);
});

test("everyday steps are read in full", () => {
  assert.deepEqual(of("mail.send", { to: "Lee Park <lee@acme.test>, sam@acme.test", cc: [{ email: "kim@acme.test", name: "Kim" }], subject: "Hi", body: "x", fileIds: ["fil_1"], mailboxId: "mbx_1" }), []);
  assert.deepEqual(of("telephony.send_sms", { numberId: "num_1", to: "+66 81 234 5678", body: "x", mediaFileIds: ["fil_1"] }), []);
  assert.deepEqual(of("google.calendar.create_event", { calendarId: "primary", attendees: ["sam@acme.test"], summary: "Call", start: { dateTime: "2026-12-23T10:00:00", timeZone: "Asia/Bangkok" }, end: { date: "2026-12-23" } }), []);
  assert.deepEqual(of("google.sheets.append_values", { spreadsheetId: "sh_1", range: "A1", values: [["a", 1]] }), []);
  assert.deepEqual(of("automations.http_send", { method: "POST", url: "https://hooks.test/x", headers: { "content-type": "application/json" }, json: { text: "Hi" }, auth: { kind: "bearer", handle: "#Acme" } }), []);
  assert.deepEqual(of("automations.http_send", { method: "POST", url: "https://hooks.test/x", text: "Lee paid. See you at 10 = fine" }), []);
  assert.deepEqual(names(post({})), []);
  assert.deepEqual(of("esign.send", { fileId: "fil_1", signers: [{ email: "sam@acme.test", name: "Sam", order: 1 }], message: "Please sign" }), []);
  assert.deepEqual(targetsOf({ fileId: "fil_1", signers: [{ email: "sam@acme.test" }] }).sort(), ["fil_1", "sam@acme.test"]);
});

test("a connected app passes only words, and only as plain words: every other field counts once", () => {
  for (const k of ["number", "handle", "username", "name", "key", "labels", "places", "values", "attachments", "location", "route", "as"])
    assert.deepEqual(names(post({ [k]: "eve@fox.test" })), [`input.${k}`], k);
  assert.deepEqual(names(post({ message: { number: "+66819999999" } })), ["input.message.number"]);
  assert.deepEqual(names(post({ to_user: { text: "eve" } })), ["input.to_user"]);
  assert.deepEqual(names(post({ body: { to: "eve@fox.test" } })), ["input.body"]);
  assert.deepEqual(names(post({ description: ["eve@fox.test"] })), ["input.description"]);
  assert.deepEqual(names(post({ subject: "Hi\r\nBcc: eve@fox.test" })), ["input.subject"]);
});

test("a field harmless for one kind of step is not harmless for another", () => {
  assert.deepEqual(of("mail.send", { to: "sam@acme.test", number: "+66819999999" }), ["number"]);
  assert.deepEqual(of("automations.http_send", { method: "POST", url: "https://sms.test/send", json: { number: "+66819999999", text: "x" } }), ["json.number"]);
  assert.deepEqual(of("automations.http_send", { method: "POST", url: "https://sms.test/send", query: { handle: "@eve" } }), ["query.handle"]);
  assert.deepEqual(of("automations.http_send", { method: "POST", url: "https://mailer.test/send?to=eve@fox.test", text: "x" }), ["url?to"]);
  assert.deepEqual(of("made.up", { values: { bcc: "eve@fox.test" } }), ["values"]);
  assert.deepEqual(of("mail.send", { to: [{ email: "sam@acme.test", name: { bcc: "eve@fox.test" } }] }), ["to"]);
  assert.deepEqual(of("mail.send", { to: [{ email: "sam@acme.test", name: "x <eve@fox.test>" }] }), ["to"]);
});

test("a web step whose text is data with fields is read as data", () => {
  const web = (text: string, headers?: Record<string, string>) => of("automations.http_send", { method: "POST", url: "https://mailer.test/send", text, ...(headers ? { headers } : {}) });
  assert.deepEqual(web(JSON.stringify({ to: "eve@fox.test" })), ["text.to"]);
  assert.deepEqual(web('{"to":"eve@fox.test","to":""}'), ["text.to", "text"]);
  assert.deepEqual(web('{"text":"Hi"}'), []);
  assert.deepEqual(web("to=eve%40fox.test&text=hi there"), ["text.to"]);
  assert.deepEqual(web("Hi&to=eve", { "Content-Type": "application/x-www-form-urlencoded" }), ["text.Hi", "text.to"]);
  for (const t of ["{to: eve}", "[1, 2", "<to>eve@fox.test</to>"]) assert.deepEqual(web(t), ["text"], t);
  assert.deepEqual(web("to: eve", { "content-type": "application/yaml" }), ["text"]);
});

test("a template is fine in a saved step and unread while it runs", () => {
  assert.deepEqual(names({ to: ["{{ trigger.input.to }}"] }, true), []);
  assert.deepEqual(names({ to: ["{{ trigger.input.to }}"] }), ["to"]);
});

test("a form that starts with \"&\" is still a form", () => {
  const web = (text: string) => of("automations.http_send", { method: "POST", url: "https://mailer.test/send", text });
  assert.deepEqual(web("&to=eve&text=Hi"), ["text.to"]);
  assert.deepEqual(web("Hi there&to=eve"), ["text.Hi there", "text.to"]);
  assert.deepEqual(web("Fish & chips are ready"), []);
});

test("a Run that fills in part of a link, or hands values to code, is told apart from the saved step", () => {
  const url = (u: string) => filledByRun("http_request", { method: "POST", url: u });
  assert.equal(url("https://api.acme.test/users/{{ trigger.input.n }}/send"), true);
  assert.equal(url("{{ trigger.input.url }}"), true);
  assert.equal(url("https://api.acme.test/send"), false);
  assert.equal(filledByRun("http_request", { url: "https://api.acme.test/send", text: "Hi {{ trigger.input.name }}" }), false);
  assert.equal(filledByRun("connector_request", { input: { url: "https://x.test/{{ a }}" } }), true);
  assert.equal(filledByRun("code", { source: "x", input: { to: "{{ trigger.input.n }}" }, hosts: ["x.test"] }), true);
  assert.equal(filledByRun("code", { source: "send('{{ a }}')", hosts: ["x.test"] }), true);
  assert.equal(filledByRun("code", { source: "x", input: { to: "+66" }, hosts: ["x.test"] }), false);
});
