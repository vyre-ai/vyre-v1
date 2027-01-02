// Secrets, rights and data: a mail server password goes once to the Vault, a test send and a removal wait for a yes, and only whoever manages domains sees any of it.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partEmailSetup } from "./email-setup.ts";

const STATUS = {
  provider: "resend", smtp: { configured: false, state: "none" }, next: HOSTILE, ready: false,
  domains: [{ id: "dom_1", name: HOSTILE, provider: "resend", verified: false, isDefault: false }],
};
const page = (me: unknown) => block(partEmailSetup, {
  "settings.whoami": me,
  "mailset.status": STATUS,
  "mailset.domain": { records: [{ purpose: "spf", type: "TXT", name: HOSTILE, value: HOSTILE, state: "pending" }] },
  "mailset.vault-items": { items: [] },
  "mailset.vault-folders": { folders: [] },
  "mailset.folder-make": { folder: { folderId: "fld_1" } },
  "mailset.item-put": { item: { id: "itm_1", handle: "#Smtp_Password" } },
  "mailset.test": { status: "sent" },
});

test("the password goes only to the Vault, restricted, and is not drawn again", async () => {
  const b = await page(OWNER);
  await b.press("server");
  for (const [k, v] of [["host", "smtp.x.test"], ["username", "u"], ["password", "pw-123"]] as const) b.type(k, v);
  await b.press("save");
  assert.deepEqual(b.sent("mailset.smtp"), [{ host: "smtp.x.test", port: 587, security: "starttls", username: "u", passwordHandle: "#Smtp_Password" }]);
  assert.equal(b.all.filter((x) => JSON.stringify(x.input).includes("pw-123")).length, 1);
  assert.deepEqual(b.sent("mailset.label").map((x) => x.label), ["restricted", "restricted"]);
  await b.press("server");
  assert.ok(!b.html().includes("pw-123"));
});

test("names are drawn as text, and sending a test or removing a domain waits for a yes", async () => {
  const b = await page(OWNER);
  await b.press("records", "dom_1");
  assert.ok(!b.html().includes("<b onmouseover"));
  await b.press("ask", "d:dom_1");
  b.type("to", "a@x.test");
  await b.press("ask", "test");
  assert.equal(b.all.length, 0);
  await b.press("test");
  await b.press("remove", "dom_1");
  assert.deepEqual(b.sent("mailset.test"), [{ to: "a@x.test", idempotencyKey: "n1" }]);
  assert.deepEqual(b.sent("mailset.remove"), [{ domainId: "dom_1" }]);
  const m = await page(MEMBER);
  assert.equal(m.html(), "");
  await m.press("remove", "dom_1");
  assert.equal(m.all.length, 0);
});
