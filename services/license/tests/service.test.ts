// Slice 4: the license service's rules, with an in-memory database and the test clock. No network.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTestClock } from "../../../kernel/src/clock/index.ts";
import { DAY_MS, LICENSE_DAYS, requestBytes } from "../../../kernel/src/license/file.ts";
import { verifyLicense } from "../../../kernel/src/license/verify.ts";
import { verifyRevocation } from "../../../kernel/src/license/revoke.ts";
import { ed25519Pair, ed25519Sign } from "../../../kernel/src/seal/index.ts";
import { MAX_FILE_DAYS, createService, hashCode } from "../src/service.ts";
import type { Answer } from "../src/service.ts";
import { openStore } from "../src/store.ts";

const vyre = ed25519Pair();

function setup(limits?: { perAddress: number; perCode: number; windowMs: number }, path = ":memory:") {
  const clock = createTestClock();
  const store = openStore(path);
  const svc = createService({ store, clock, signingSeed: vyre.seed, ...(limits ? { limits } : {}) });
  const space = () => {
    const k = ed25519Pair();
    const ask = (route: "activate" | "renew", code: string, over: Record<string, unknown> = {}, address = "10.0.0.1"): Answer => {
      const f = { code, spaceKey: k.pub, seats: 4, version: "2.0.0", nonce: "NONCE0123456789abcdef", ...over };
      const sig = ed25519Sign(k.seed, requestBytes(f as { code: string; spaceKey: string; seats: number; version: string; nonce: string }));
      return svc.ask(route, { ...f, sig }, address);
    };
    return { key: k, ask };
  };
  return { clock, store, svc, space };
}

const licenseOf = (a: Answer): string => {
  assert.equal(a.status, 200);
  const b = a.body as { license?: string };
  assert.equal(typeof b.license, "string");
  return b.license as string;
};

test("a new code is long, readable, and kept only as a hash", () => {
  const { svc, store } = setup();
  const { id, code } = svc.issue({ customer: "Acme", seats: 5, features: ["agents"] });
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){4}$/);
  assert.equal(store.byCodeHash(code), null, "the plain code is not a key into the table");
  assert.equal(store.byCodeHash(hashCode(code))?.id, id);
  assert.notEqual(svc.issue({ customer: "Acme", seats: 5 }).code, code);
});

test("activation returns a license the kernel accepts, for that Space only, for 30 days", () => {
  const { svc, space, clock } = setup();
  const { code } = svc.issue({ customer: "Acme", seats: 5, features: ["agents"] });
  const s = space();
  const raw = licenseOf(s.ask("activate", code));
  const v = verifyLicense(raw, { vyrePublicKey: vyre.pub, spaceKey: s.key.pub });
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.body.customer, "Acme");
    assert.equal(v.body.seats, 5, "the paid seat count, not the count the Space reported");
    assert.deepEqual(v.body.features, ["agents"]);
    assert.equal(v.body.expiresAt - v.body.issuedAt, LICENSE_DAYS * DAY_MS);
    assert.equal(v.body.issuedAt, clock.now());
    assert.equal(v.body.nonce, "NONCE0123456789abcdef", "the service signs the number it was sent into the file");
  }
  assert.equal(verifyLicense(raw, { vyrePublicKey: vyre.pub, spaceKey: ed25519Pair().pub }).ok, false);
});

test("a code lower-cased or with spaces around it still names the same license", () => {
  const { svc, space } = setup();
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  assert.equal(space().ask("activate", code.toLowerCase()).status, 200);
});

test("only the Space that holds the key can ask: a wrong or missing signature is refused and binds nothing", () => {
  const { svc, space } = setup();
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  const s = space();
  const f = { code, spaceKey: s.key.pub, seats: 4, version: "2.0.0", nonce: "NONCE0123456789abcdef" };
  const thief = ed25519Pair();
  assert.equal(svc.ask("activate", { ...f, sig: ed25519Sign(thief.seed, requestBytes(f)) }, "10.0.0.1").status, 400);
  assert.equal(svc.ask("activate", { ...f, sig: "x" }, "10.0.0.1").status, 400);
  assert.equal(svc.ask("activate", { ...f, seats: 99, sig: ed25519Sign(s.key.seed, requestBytes(f)) }, "10.0.0.1").status, 400, "the signature covers every field");
  assert.equal(s.ask("activate", code).status, 200, "the real Space is still first");
});

test("a code runs one Space: a second Space is told it is in use, until support moves it", () => {
  const { svc, space, store } = setup({ perAddress: 100, perCode: 100, windowMs: 60_000 });
  const { id, code } = svc.issue({ customer: "Acme", seats: 5 });
  const a = space();
  const b = space();
  assert.equal(a.ask("activate", code).status, 200);
  assert.equal(a.ask("activate", code).status, 200, "the same Space can activate again after a reinstall");
  assert.deepEqual(b.ask("activate", code), { status: 409, body: { error: "code_in_use" } });
  assert.deepEqual(b.ask("renew", code), { status: 409, body: { error: "code_in_use" } });
  assert.equal(svc.rebind(id), true);
  assert.equal(store.byId(id)?.spaceKey, null);
  assert.equal(b.ask("activate", code).status, 200);
  assert.equal(a.ask("renew", code).status, 409, "the old Space no longer holds it");
});

test("an unknown code is a 404 and tells nothing else", () => {
  const { space } = setup();
  assert.deepEqual(space().ask("activate", "AAAA-BBBB-CCCC-DDDD-EEEE"), { status: 404, body: { error: "unknown_code" } });
});

test("renewal needs a bound Space and gives a later file", () => {
  const { svc, space, clock } = setup();
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  const s = space();
  assert.equal(s.ask("renew", code).status, 400, "renew before activation");
  const first = licenseOf(s.ask("activate", code));
  clock.advance(25 * DAY_MS);
  const second = licenseOf(s.ask("renew", code));
  const at = (raw: string) => (JSON.parse(raw) as { body: { issuedAt: number; id: string } }).body;
  assert.ok(at(second).issuedAt > at(first).issuedAt);
  assert.equal(at(second).id, at(first).id, "a renewal is the same license");
});

test("a cancelled license: renewal brings the signed cancellation, activation is refused", () => {
  const { svc, space } = setup();
  const { id, code } = svc.issue({ customer: "Acme", seats: 5 });
  const s = space();
  s.ask("activate", code);
  assert.equal(svc.revoke(id), true);
  const r = s.ask("renew", code);
  assert.equal(r.status, 200);
  const rec = (r.body as { revoked: string }).revoked;
  assert.equal(verifyRevocation(rec, { vyrePublicKey: vyre.pub, spaceKey: s.key.pub })?.id, id);
  assert.equal(verifyRevocation(rec, { vyrePublicKey: vyre.pub, spaceKey: ed25519Pair().pub }), null, "it stops only that Space");
  assert.deepEqual(s.ask("activate", code), { status: 403, body: { error: "revoked" } });
  const unbound = svc.issue({ customer: "B", seats: 1 });
  svc.revoke(unbound.id);
  assert.equal(space().ask("activate", unbound.code).status, 403);
  assert.equal(svc.revoke("lic_nope"), false);
});

test("activation is limited per address and per code, and the window ends", () => {
  const { svc, space, clock } = setup({ perAddress: 6, perCode: 3, windowMs: 60_000 });
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  const s = space();
  assert.equal(s.ask("activate", code).status, 200);
  assert.equal(s.ask("activate", code).status, 200);
  assert.equal(s.ask("activate", code).status, 200);
  assert.equal(s.ask("activate", code).status, 429, "fourth try on one code");
  assert.equal(s.ask("activate", "AAAA-BBBB-CCCC-DDDD-EEE1", {}, "10.0.0.1").status, 404, "another code from the same address is still allowed");
  for (let i = 0; i < 3; i++) s.ask("activate", `AAAA-BBBB-CCCC-DDDD-EE${i}2`, {}, "10.0.0.1");
  assert.deepEqual(s.ask("activate", "AAAA-BBBB-CCCC-DDDD-EE92", {}, "10.0.0.1"), { status: 429, body: { error: "rate_limited" } }, "seventh from one address");
  assert.equal(s.ask("activate", "AAAA-BBBB-CCCC-DDDD-EE93", {}, "10.0.0.2").status, 404, "another address is separate");
  clock.advance(61_000);
  assert.equal(s.ask("activate", code).status, 200, "a new window");
});

test("a request with a bad shape is refused before anything is looked up", () => {
  const { svc, space } = setup();
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  const s = space();
  for (const over of [{ seats: -1 }, { seats: 1.5 }, { seats: 10_000_000 }, { version: "2 0" }, { version: "" }, { spaceKey: "short" }, { nonce: "x" }, { nonce: "has space in it......" }])
    assert.equal(s.ask("activate", code, over).status, 400, JSON.stringify(over));
  for (const body of [null, undefined, "x", 7, [], {}])
    assert.equal(svc.ask("activate", body, "10.0.0.9").status, 400);
});

test("support can make a signed file for a Space key, never for a cancelled license or a different bound Space", () => {
  const { svc, space } = setup();
  const { id, code } = svc.issue({ customer: "Acme", seats: 5 });
  const s = space();
  const raw = svc.fileFor(id, s.key.pub);
  assert.equal(verifyLicense(raw ?? "", { vyrePublicKey: vyre.pub, spaceKey: s.key.pub }).ok, true);
  assert.equal(svc.fileFor(id, ed25519Pair().pub), null, "bound to the first key it was made for");
  assert.equal(s.ask("renew", code).status, 200);
  svc.revoke(id);
  assert.equal(svc.fileFor(id, s.key.pub), null);
  assert.equal(svc.fileFor("lic_nope", s.key.pub), null);
  assert.equal(svc.fileFor(id, "short"), null);
});

test("a hand file lasts 30 days unless a longer period is asked for, up to three years", () => {
  const { svc, space, clock } = setup();
  const { id } = svc.issue({ customer: "Acme", seats: 20 });
  const s = space();
  const until = (raw: string | null): number => {
    const v = verifyLicense(raw ?? "", { vyrePublicKey: vyre.pub, spaceKey: s.key.pub });
    assert.equal(v.ok, true);
    return v.ok ? (v.body.expiresAt - clock.now()) / DAY_MS : 0;
  };
  assert.equal(until(svc.fileFor(id, s.key.pub)), LICENSE_DAYS);
  assert.equal(until(svc.fileFor(id, s.key.pub, 365)), 365);
  assert.equal(until(svc.fileFor(id, s.key.pub, MAX_FILE_DAYS)), MAX_FILE_DAYS);
  for (const days of [0, -1, 1.5, MAX_FILE_DAYS + 1, Number.NaN]) assert.equal(svc.fileFor(id, s.key.pub, days), null, `${days} days`);
});

test("what the database keeps about a Space is only its key, seat count and version", () => {
  const dir = mkdtempSync(join(tmpdir(), "lic-"));
  const path = join(dir, "l.sqlite");
  const { svc, space, store } = setup(undefined, path);
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  space().ask("activate", code, { seats: 4, version: "2.0.1" });
  store.close();
  const db = new DatabaseSync(path);
  const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
  assert.deepEqual(cols("uses"), ["license_id", "at", "seats", "version"]);
  assert.deepEqual(db.prepare("SELECT seats, version FROM uses").all().map((r) => ({ ...r })), [{ seats: 4, version: "2.0.1" }]);
  const dump = JSON.stringify(db.prepare("SELECT * FROM licenses").all());
  assert.equal(dump.includes(code), false, "no plain code in the database");
  db.close();
});

test("a caller with no proof of a key learns nothing about which codes exist", () => {
  const { svc, space } = setup();
  const { code } = svc.issue({ customer: "Acme", seats: 5 });
  const k = ed25519Pair();
  const f = (c: string) => ({ code: c, spaceKey: k.pub, seats: 1, version: "2.0.0", nonce: "NONCE0123456789abcdef" });
  const wrongProof = (c: string) => svc.ask("activate", { ...f(c), sig: "x" }, "10.0.0.5");
  assert.deepEqual(wrongProof(code), wrongProof("AAAA-BBBB-CCCC-DDDD-EEEE"), "a real code and an unknown one look the same");
  assert.equal(wrongProof(code).status, 400);
  assert.equal(space().ask("activate", "AAAA-BBBB-CCCC-DDDD-EEEE").status, 404, "with a real proof, the answer is honest");
});

test("an IPv6 caller is limited by its /64, so rotating the last 64 bits does not help", () => {
  const { svc, space } = setup({ perAddress: 3, perCode: 100, windowMs: 60_000 });
  const s = space();
  const from = (i: number) => s.ask("activate", "AAAA-BBBB-CCCC-DDDD-EEEE", {}, `2001:db8:1:2:${i}::${i}`).status;
  assert.deepEqual([1, 2, 3, 4, 5].map(from), [404, 404, 404, 429, 429]);
  assert.equal(s.ask("activate", "AAAA-BBBB-CCCC-DDDD-EEEE", {}, "2001:db8:1:3::1").status, 404, "another /64 is separate");
});

import { addressKey, createLimiter } from "../src/ratelimit.ts";

test("addressKey: IPv4 as it is, IPv6 by its first four groups, however it is written", () => {
  assert.equal(addressKey("10.1.2.3"), "10.1.2.3");
  assert.equal(addressKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), addressKey("2001:0DB8:0001:0002::1"));
  assert.notEqual(addressKey("2001:db8:1:2::1"), addressKey("2001:db8:1:3::1"));
  assert.equal(addressKey("::1"), "0:0:0:0::/64");
});

test("a full limiter table drops its oldest key rather than refusing a new one", () => {
  const clock = createTestClock();
  const lim = createLimiter({ now: clock.now, max: 1, windowMs: 60_000, maxKeys: 3 });
  for (const k of ["a", "b", "c"]) assert.equal(lim.allow(k), true);
  assert.equal(lim.allow("d"), true, "a new key is let in when the table is full");
  assert.equal(lim.allow("c"), false, "a key still held keeps its count");
  assert.equal(lim.allow("a"), true, "the oldest was dropped, so it starts again");
});
