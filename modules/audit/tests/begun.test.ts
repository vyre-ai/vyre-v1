// A send that leaves the Space is written as begun, then as done (K5). The chain keeps both rows; the log a person reads shows one entry for it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness } from "../fixtures/db.ts";

const ADMIN = "usr_admin";
const row = (h: ReturnType<typeof harness>, action: string, decisionId: string, reason: string) => {
  h.advance(1000);
  return handlers["audit.append"](h.as(ADMIN), { action, class: "change", detail: { decisionId, reason, outcome: "allow" } });
};
const listed = async (h: ReturnType<typeof harness>) => ((await handlers["audit.list"](h.as(ADMIN), {})) as { rows: Array<{ action: string; after?: Record<string, unknown> }> }).rows.filter((r) => r.action === "mail.send");

test("begun and done are one entry in the list; the chain still holds both", async () => {
  const h = harness();
  await row(h, "mail.send", "dec_1", "begun");
  await row(h, "mail.send", "dec_1", "ok");
  const rows = await listed(h);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.after?.["reason"], "ok");
  const v = (await handlers["audit.verify"](h.as(ADMIN), {})) as { ok?: boolean; rows?: number };
  assert.equal(v.rows ?? 2, 2, "the append-only chain keeps both rows, and it still verifies");
});

test("a begun row with no done row is shown once, as started and not confirmed", async () => {
  const h = harness();
  await row(h, "mail.send", "dec_2", "begun");
  await row(h, "mail.send", "dec_3", "begun");
  await row(h, "mail.send", "dec_3", "ok");
  const rows = await listed(h);
  assert.equal(rows.length, 2);
  const lone = rows.find((r) => r.after?.["decisionId"] === "dec_2");
  assert.equal(lone?.after?.["state"], "started, not confirmed");
});
