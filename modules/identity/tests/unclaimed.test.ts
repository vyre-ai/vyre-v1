// The sign-in page learns that nobody owns the Space yet (first-run walk, 18 Dec): identity.sign_in_options says `unclaimed` while a claim link is unused, and says nothing once it is spent.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { claimIssue } from "../handlers/claim.ts";
import { harness } from "./wire.ts";
import { provisionAccount } from "../projections.ts";
import { SEED_PERSON } from "../fixtures/seed.ts";

const options = (h: ReturnType<typeof harness>) =>
  (handlers["identity.sign_in_options"] as (ctx: unknown, i: object) => Promise<Record<string, unknown>>)(h.anon, {});

test("a Space with no unused claim link says nothing about being unclaimed", async () => {
  const h = harness();
  const o = await options(h);
  assert.ok(!("unclaimed" in o));
});

test("while a claim link is unused the Space says it is unclaimed, and once the link is spent it stops", async () => {
  const h = harness();
  assert.ok(claimIssue(h.anon, { personId: "usr_owner" }));
  assert.equal((await options(h)).unclaimed, true);
  h.raw.run("UPDATE identity_codes SET used_at = ? WHERE kind = ?", 1, "claim");
  assert.ok(!("unclaimed" in (await options(h))));
});

test("a new link replaces the old one: it is still unclaimed, and still one answer", async () => {
  const h = harness();
  claimIssue(h.anon, { personId: "usr_owner" });
  claimIssue(h.anon, { personId: "usr_owner" });
  assert.equal((await options(h)).unclaimed, true);
});

test("an owner who got an account another way, with a stale claim row left behind, still sees the sign-in form", async () => {
  const h = harness();
  assert.ok(claimIssue(h.anon, { personId: SEED_PERSON.personId }));
  await provisionAccount(h.anon, SEED_PERSON);
  assert.ok(!("unclaimed" in (await options(h))), "the person has an account, so the stale row says nothing");
  assert.equal(claimIssue(h.anon, { personId: SEED_PERSON.personId }), null);
  assert.deepEqual(
    h.raw.all("SELECT used_at FROM identity_codes WHERE kind = ? AND used_at IS NULL", "claim"),
    [],
    "the next start marks the stale row used even though it issues nothing",
  );
});

test("an expired link does not hide the sign-in form", async () => {
  const h = harness();
  claimIssue(h.anon, { personId: "usr_owner" });
  h.raw.run("UPDATE identity_codes SET expires_at = ? WHERE kind = ?", 1, "claim");
  assert.ok(!("unclaimed" in (await options(h))));
});
