// Rights and data: sending rules and the do-not-contact list change only for whoever may, and loosening or taking off waits for a yes.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partDoNotContact } from "./do-not-contact.ts";
import { partSendRules } from "./send-rules.ts";

const rules = (me: unknown) => block(partSendRules, {
  "settings.whoami": me,
  "limits.cap": { row: { value: 500 } },
  "limits.window": { row: { value: "8-20" } },
  "limits.throttle": { row: { value: 20 } },
});
const ROW = { id: "sup_1", channel: "email", address: HOSTILE, reason: "manual", addedAt: 5 };
const list = (me: unknown) => block(partDoNotContact, { "settings.whoami": me, "dnc.list": { rows: [ROW] } });

test("a looser rule is sent only after a yes, a tighter one at once, and a member changes none", async () => {
  const b = await rules(OWNER);
  await b.press("to", "cap:2000");
  assert.equal(b.all.length, 0);
  await b.press("yes", "cap:2000");
  await b.press("to", "window:9-17");
  assert.deepEqual(b.sent("limits.set"), [{ key: "send.cap", value: 2000 }, { key: "send.window", value: "9-17" }]);
  const m = await rules(MEMBER);
  assert.ok(!m.html().includes("limits-to"));
  await m.press("yes", "cap:10000");
  assert.equal(m.all.length, 0);
});

test("an address is drawn as text, comes off only with a reason, and a member can add but not take off", async () => {
  const b = await list(OWNER);
  assert.ok(!b.html().includes("<b onmouseover"));
  await b.press("ask", "sup_1");
  assert.ok(!b.html().includes("<b onmouseover"));
  await b.press("off", "sup_1");
  assert.equal(b.all.length, 0);
  b.type("reason", "asked back");
  await b.press("off", "sup_1");
  assert.deepEqual(b.sent("dnc.remove"), [{ suppressionId: "sup_1", note: "asked back" }]);
  const m = await list(MEMBER);
  assert.ok(m.html().includes("dnc-add") && !m.html().includes("dnc-ask"));
  m.type("entry", "a@x.test, +15550100");
  await m.press("add");
  assert.deepEqual(m.sent("dnc.add"), [{ channel: "email", addresses: ["a@x.test"], reason: "manual" }, { channel: "sms", addresses: ["+15550100"], reason: "manual" }]);
});
