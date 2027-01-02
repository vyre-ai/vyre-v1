// Rights and data: opening a shared inbox to everyone, disconnecting it or removing an address waits for a yes, and a member is offered none of it.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partSharedInboxes } from "./shared-inboxes.ts";

const page = (me: unknown) => block(partSharedInboxes, {
  "settings.whoami": me,
  "sinbox.list": { mailboxes: [{ id: "mbx_1", address: HOSTILE, title: HOSTILE, privacy: "people", state: "syncing" }], total: 1 },
  "sinbox.health": { inboxes: [{ mailboxId: "mbx_1", state: "failing", problem: { reason: HOSTILE, fix: HOSTILE } }] },
  "sinbox.routes": { routes: [{ id: "rte_1", domainId: "dom_1", localPart: HOSTILE, mailboxId: "mbx_1" }] },
  "sinbox.domains": { domains: [{ id: "dom_1", name: HOSTILE }] },
});

test("an owner widens, disconnects and unroutes only after asking, and names stay text", async () => {
  const b = await page(OWNER);
  for (const key of ["s:mbx_1", "x:mbx_1", "r:rte_1"]) {
    await b.press("ask", key);
    assert.ok(!b.html().includes("<b onmouseover"));
  }
  await b.press("adding", "mbx_1");
  assert.ok(!b.html().includes("<b onmouseover"));
  assert.equal(b.all.length, 0);
  await b.press("widen", "mbx_1");
  await b.press("disconnect", "mbx_1");
  await b.press("unroute", "rte_1");
  assert.deepEqual(b.all.map((x) => [x.name, x.input]), [
    ["sinbox.privacy", { mailboxId: "mbx_1", privacy: "space" }],
    ["sinbox.disconnect", { mailboxId: "mbx_1" }],
    ["sinbox.unroute", { routeId: "rte_1", domainId: "dom_1" }],
  ]);
});

test("a member reads an inbox and changes nothing", async () => {
  const m = await page(MEMBER);
  assert.ok(!m.html().includes("data-a="), m.html());
  for (const name of ["widen", "disconnect", "unroute", "create"]) await m.press(name, "mbx_1");
  assert.equal(m.all.length, 0);
});
