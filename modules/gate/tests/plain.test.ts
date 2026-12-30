import test from "node:test";
import assert from "node:assert/strict";
import { opensIn, plainOnly } from "../../../lib/grants.ts";

const mail = (over: Record<string, unknown>) => plainOnly("mail.send", { mailboxId: "mbx_1", to: [{ address: "lee@acme.test", name: "Lee" }], subject: "Update", text: "Hello Lee.\nSee you at 3.30, e.g. by the door.", idempotencyKey: "k", ...over });

test("plain words go; anything else asks", () => {
  assert.equal(mail({}), true);
  assert.equal(mail({ text: "Thanks \u2764\uFE0F see you \u{1F44D} at 1\uFE0F\u20E3." }), true, "ordinary emoji are words");
  assert.equal(mail({ html: "", attachments: [] }), true, "empty fields carry nothing");
  for (const [what, over] of [
    ["formatting", { html: "<p>Hello Lee.</p>" }],
    ["a template", { templateKey: "welcome", recordId: "rec_1" }],
    ["another answer address", { replyTo: "x@evil.test" }],
    ["a stored mail", { replyToMessageId: "msg_1" }],
    ["a saved draft", { draftId: "drf_1" }],
    ["a file", { attachments: ["fil_1"] }],
    ["a field nobody named", { extra: "x" }],
    ["a link", { text: "Read https://evil.test/x?d=secret" }],
    ["a link with no scheme", { text: "Read evil.test/x" }],
    ["a bare name", { text: "Read secret.evil.test" }],
    ["a protocol relative link", { text: "Read //evil" }],
    ["numbers for a name", { text: "Read 10.1.2.3" }],
    ["a mail address to open", { text: "Write to stranger@evil.test" }],
    ["a wide letter dot", { text: "Read evil\uFF0Etest" }],
    ["an ideographic stop", { text: "Read evil\u3002test" }],
    ["a hidden letter", { text: "Hello\u200Bthere" }],
    ["an unseen variation sign", { text: "Hello\uFE01there" }],
    ["a variation sign from the tag block", { text: "Hello\u{E0123}there" }],
    ["a joiner with no glyph", { text: "Hello\u034Fthere" }],
    ["a blank braille cell", { text: "Hello\u2800there" }],
    ["a picture mark after a letter", { text: "Hello\uFE0Fthere" }],
    ["a name in Thai letters", { text: "Read \u0E14\u0E35.com" }],
    ["a name ending in Hindi letters", { text: "Read evil.\u092D\u093E\u0930\u0924" }],
    ["an emoji name", { text: "Read \u{1F4A9}.la" }],
    ["a bare IPv6 address", { text: "Read [2001:db8::1]" }],
    ["a Markdown link", { text: "Ask [Alice](/x)" }],
    ["a tag", { text: "Hello <img src=x>" }],
    ["an entity", { text: "evil&#46;test" }],
    ["a name that is an address", { to: [{ address: "lee@acme.test", name: "evil.test/x" }] }],
    ["a link in the subject", { subject: "www.evil.test" }],
  ] as const) assert.equal(mail(over), false, what);
});

test("a call and a calendar invite are never plain, and a text with a picture is not", () => {
  assert.equal(plainOnly("chat.message_person", { to: "usr_1", body: "Done." }), true);
  assert.equal(plainOnly("telephony.send_sms", { numberId: "n", to: "+15550100", body: "Done." }), true);
  assert.equal(plainOnly("telephony.send_sms", { numberId: "n", to: "+15550100", body: "Done.", mediaFileIds: ["fil_1"] }), false);
  for (const cap of ["telephony.call", "calendar.create_event", "google.calendar.create_event", "resend.send_email", "google.gmail.send"])
    assert.equal(plainOnly(cap, { to: "+15550100", body: "Done." }), false, cap);
});

test("every piece of a send that could be opened is named, whole", () => {
  const open = (over: Record<string, unknown>) => opensIn({ mailboxId: "mbx_1", to: [{ address: "lee@acme.test", name: "Lee" }], subject: "Update", text: "Hello.", idempotencyKey: "a.bc", ...over });
  assert.deepEqual(open({}), []);
  assert.deepEqual(open({ text: "See you at 3.30, e.g. by the door." }), []);
  assert.deepEqual(open({ text: "Read (https://acme.test/a,SECRET)." }), ["https://acme.test/a,SECRET"]);
  assert.deepEqual(open({ text: "Go to www.evil.test?d=secret now" }), ["www.evil.test?d=secret"]);
  assert.equal(open({ html: "<a href=\"https://acme.test/a\nSECRET\">here</a>" })!.includes("https://acme.test/aSECRET"), true);
  assert.equal(open({ html: "<img src=\"//evil.test/p\">" }), null);
  assert.equal(open({ to: [{ address: "lee@acme.test", name: "evil.test" }] })!.includes("evil.test"), true);
  for (const over of [{ html: "<a href=\"&#104;ttps://evil.test\">x</a>" }, { html: "<a href=\"evil&period;test\">x</a>" }, { text: "a\u200Bb" }, { html: "<p style=\"background:url(https\\3a //x)\">x</p>" }, { templateKey: "t" }, { draftId: "d" }, { messageId: "m" }])
    assert.equal(open(over), null, JSON.stringify(over));
});
