// Slice 1: the license file and its check. Every test here fails if the protection it names is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import { ed25519Pair } from "../src/seal/box.ts";
import { DAY_MS, LICENSE_DAYS, encodeLicense, parseLicense, signLicense } from "../src/license/file.ts";
import type { LicenseBody } from "../src/license/file.ts";
import { verifyLicense } from "../src/license/verify.ts";
import { SpaceKeyError, openSpaceKey } from "../src/license/keys.ts";
import type { KeyValue } from "../src/license/keys.ts";

// Test keys only. The real Vyre public key is a build input and is never in the repository.
const vyre = ed25519Pair();
const other = ed25519Pair();
const space = ed25519Pair();
const T0 = 1_760_000_000_000;

const body = (over: Partial<LicenseBody> = {}): LicenseBody => ({
  id: "lic_test1",
  space: "spc_aaaaaaaaaaaa",
  customer: "Test Firm",
  seats: 5,
  features: ["agents", "automations"],
  issuedAt: T0,
  expiresAt: T0 + LICENSE_DAYS * DAY_MS,
  spaceKey: space.pub,
  ...over,
});
const ctx = { vyrePublicKey: vyre.pub, spaceKey: space.pub };
const mem = (): KeyValue & { rows: Map<string, string> } => {
  const rows = new Map<string, string>();
  return { rows, get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
};

test("a license signed by Vyre for this Space verifies and keeps every field", () => {
  const r = verifyLicense(encodeLicense(signLicense(body(), vyre.seed)), ctx);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.body, body());
});

test("a license is 30 days", () => {
  assert.equal(LICENSE_DAYS, 30);
});

test("a license signed by any other key is refused", () => {
  const r = verifyLicense(encodeLicense(signLicense(body(), other.seed)), ctx);
  assert.deepEqual(r, { ok: false, reason: "bad_signature" });
});

test("changing any signed field after signing is refused", () => {
  const good = signLicense(body(), vyre.seed);
  const edits: Array<[string, Partial<LicenseBody>]> = [
    ["seats", { seats: 500 }],
    ["expiry", { expiresAt: T0 + 3650 * DAY_MS }],
    ["customer", { customer: "Someone Else" }],
    ["features", { features: ["agents", "automations", "everything"] }],
    ["id", { id: "lic_other" }],
    ["issued", { issuedAt: T0 + DAY_MS }],
  ];
  for (const [name, change] of edits) {
    const forged = { ...good, body: { ...good.body, ...change } };
    assert.deepEqual(verifyLicense(JSON.stringify(forged), ctx), { ok: false, reason: "bad_signature" }, name);
  }
});

test("a flipped signature byte is refused", () => {
  const good = signLicense(body(), vyre.seed);
  const flipped = (good.sig[0] === "A" ? "B" : "A") + good.sig.slice(1);
  assert.deepEqual(verifyLicense(JSON.stringify({ ...good, sig: flipped }), ctx), { ok: false, reason: "bad_signature" });
});

test("a genuine license made for another Space's key is refused on this Space", () => {
  const elsewhere = ed25519Pair();
  const raw = encodeLicense(signLicense(body({ spaceKey: elsewhere.pub }), vyre.seed));
  assert.deepEqual(verifyLicense(raw, ctx), { ok: false, reason: "wrong_space_key" });
});

test("a genuine license that names another Space id is refused when the id is known", () => {
  const raw = encodeLicense(signLicense(body({ space: "spc_bbbbbbbbbbbb" }), vyre.seed));
  assert.deepEqual(verifyLicense(raw, { ...ctx, spaceId: "spc_aaaaaaaaaaaa" }), { ok: false, reason: "wrong_space" });
  assert.equal(verifyLicense(raw, ctx).ok, true, "with no id to compare, the key alone decides");
});

test("a build with no Vyre key accepts nothing, even a file signed by an empty-key guess", () => {
  const raw = encodeLicense(signLicense(body(), vyre.seed));
  assert.deepEqual(verifyLicense(raw, { ...ctx, vyrePublicKey: "" }), { ok: false, reason: "bad_signature" });
});

test("files that are not licenses are unreadable, never a throw", () => {
  const good = signLicense(body(), vyre.seed);
  const bad = [
    "",
    "not json",
    "[]",
    "null",
    JSON.stringify({ ...good, v: 2 }),
    JSON.stringify({ ...good, sig: 7 }),
    JSON.stringify({ ...good, body: { ...good.body, seats: 0 } }),
    JSON.stringify({ ...good, body: { ...good.body, seats: 1.5 } }),
    JSON.stringify({ ...good, body: { ...good.body, expiresAt: good.body.issuedAt } }),
    JSON.stringify({ ...good, body: { ...good.body, spaceKey: "short" } }),
    JSON.stringify({ ...good, body: { ...good.body, features: "agents" } }),
    "x".repeat(20_000),
  ];
  for (const raw of bad) assert.deepEqual(verifyLicense(raw, ctx), { ok: false, reason: "unreadable" }, raw.slice(0, 40));
  assert.equal(parseLicense(JSON.stringify(good)) !== null, true);
});

test("the Space makes its key once, keeps it sealed, and gets the same key back", () => {
  const kv = mem();
  const a = openSpaceKey(kv, "r".repeat(32));
  const b = openSpaceKey(kv, "r".repeat(32));
  assert.equal(a.publicKey(), b.publicKey());
  assert.equal(kv.rows.size, 1);
  const stored = [...kv.rows.values()][0] ?? "";
  assert.equal(stored.includes(a.publicKey()), false, "the stored value is sealed, not readable");
  const sig = a.sign(new TextEncoder().encode("x"));
  assert.equal(typeof sig, "string");
});

test("a Space key that no longer opens is never silently replaced", () => {
  const kv = mem();
  const first = openSpaceKey(kv, "r".repeat(32)).publicKey();
  assert.throws(() => openSpaceKey(kv, "q".repeat(32)), SpaceKeyError);
  const [slot, value] = [...kv.rows.entries()][0] ?? ["", ""];
  const box = JSON.parse(value) as { ct: string };
  box.ct = (box.ct[0] === "Z" ? "Y" : "Z") + box.ct.slice(1);
  kv.set(slot, JSON.stringify(box));
  assert.throws(() => openSpaceKey(kv, "r".repeat(32)), SpaceKeyError);
  assert.equal(kv.rows.size, 1, "no new key was written");
  assert.notEqual(first, "");
});

test("the Space key refuses a missing root key", () => {
  assert.throws(() => openSpaceKey(mem(), ""), SpaceKeyError);
});

test("two Spaces get different keys", () => {
  assert.notEqual(openSpaceKey(mem(), "r".repeat(32)).publicKey(), openSpaceKey(mem(), "r".repeat(32)).publicKey());
});
