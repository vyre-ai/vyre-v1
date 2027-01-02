// Secrets, rights and data: a company key goes once to the Vault, bringing people in and stopping it wait for a yes, and only whoever manages connections sees any of it.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partCompanyConnect } from "./company-connect.ts";

const KEY = JSON.stringify({ type: "service_account", client_email: "a@p.test", private_key: "PRIVATE-123" });
const status = (next: string, extra = {}) => ({
  started: true, provider: "google", title: HOSTILE, data: { mail: true, calendar: true, files: false }, next, probeLine: HOSTILE,
  steps: [{ id: next, title: HOSTILE, done: false }], mapped: 1, excluded: [], connected: false, ...extra,
});
const page = (me: unknown, st: unknown) => block(partCompanyConnect, {
  "settings.whoami": me,
  "coco.company.status": st,
  "coco.company.script": { shell: HOSTILE, url: "javascript:alert(1)", script: HOSTILE },
  "coco.company.check": { ok: false, problem: HOSTILE },
  "coco.google.dwd.members": { members: [{ email: HOSTILE, mapped: true, excluded: false }] },
  "coco.google.directory.list": { people: [{ email: "b@x.test", name: HOSTILE, suspended: false }] },
  "coco.google.directory.import": { invited: [{ email: HOSTILE, inviteId: "inv_1", link: "https://x.test/join" }], skipped: [] },
  "coco.vault-items": { items: [] },
  "coco.vault-folders": { folders: [] },
  "coco.folder-make": { folder: { folderId: "fld_1" } },
  "coco.item-put": { item: { id: "itm_1", handle: "#Google_DWD" } },
});

test("the key goes only to the Vault, restricted, and is not drawn again", async () => {
  const b = await page(OWNER, status("access_key"));
  assert.ok(!b.html().includes("<b onmouseover") && !b.html().includes('href="javascript'));
  b.type("key", "nonsense");
  await b.press("key");
  assert.equal(b.all.length, 0);
  b.type("key", KEY);
  await b.press("key");
  assert.equal(b.all.filter((x) => JSON.stringify(x.input).includes("PRIVATE-123")).length, 1);
  assert.deepEqual(b.sent("coco.label").map((x) => x.label), ["restricted", "restricted"]);
  assert.ok(!b.html().includes("PRIVATE-123") && !b.html().includes("<b onmouseover"));
});

test("names are drawn as text, and inviting, connecting and leaving someone out wait for a yes", async () => {
  const b = await page(OWNER, status("confirm"));
  await b.press("directory");
  await b.press("pick", "b@x.test");
  await b.press("ask", "invite");
  await b.press("ask", "connect");
  await b.press("ask", `x:${HOSTILE}`);
  assert.equal(b.all.length, 0);
  assert.ok(!b.html().includes("<b onmouseover"));
  await b.press("invite");
  assert.deepEqual(b.sent("coco.google.directory.import"), [{ people: [{ email: "b@x.test", role: "rol_member" }], idempotencyKey: "n1" }]);
  assert.ok(!b.html().includes("x.test/join") && !b.html().includes("<b onmouseover"));
  await b.press("connect");
  assert.equal(b.sent("coco.company.connect").length, 1);
});

test("someone who does not manage connections sees nothing and presses nothing", async () => {
  const b = await page(MEMBER, status("confirm"));
  assert.equal(b.html(), "");
  await b.press("connect");
  assert.equal(b.all.length, 0);
});
