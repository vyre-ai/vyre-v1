// Slice 3: activation and renewal on the Space's side, against an in-test stand-in for Vyre's service.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { ed25519Pair, ed25519Verify } from "../../kernel/src/seal/box.ts";
import { DAY_MS, GRACE_DAYS, LICENSE_DAYS, encodeLicense, requestBytes, signLicense } from "../../kernel/src/license/file.ts";
import { createActivation, LICENSE_SENDS_LINE, RETRY_GAP_MS } from "../src/license-activate.ts";
import type { ActivationRequest, Reply, Send } from "../src/license-activate.ts";
import { createLicenseKeeper } from "../../kernel/src/license/keeper.ts";
import type { KeyValue } from "../../kernel/src/license/keys.ts";
import { signRevocation } from "../../kernel/src/license/revoke.ts";

const vyre = ed25519Pair();
const other = ed25519Pair();
const ROOT = "r".repeat(32);
const CODE = "ABCD-EFGH-IJKL-MNOP";

const mem = (): KeyValue & { rows: Map<string, string> } => {
  const rows = new Map<string, string>();
  return { rows, get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
};

function world() {
  const clock = createTestClock();
  const kv = mem();
  const keeper = createLicenseKeeper({ kv, rootKey: ROOT, clock, vyrePublicKey: vyre.pub });
  const sent: Array<{ path: string; req: ActivationRequest }> = [];
  let answer: (req: ActivationRequest) => Reply | Promise<Reply> = (req) => ({ kind: "license", file: license(req.spaceKey) });
  let id = 0;
  // Vyre's own time, which a test may set apart from the Space's clock.
  const svc: { now?: number } = {};
  let lastNonce: string | undefined;
  const license = (spaceKey: string, over: { id?: string; seed?: string; nonce?: string } = {}): string => {
    const nonce = over.nonce ?? lastNonce;
    const at = svc.now ?? clock.now();
    return encodeLicense(
      signLicense(
        {
          id: over.id ?? `lic_${++id}`,
          space: "spc_aaaaaaaaaaaa",
          customer: "Test Firm",
          seats: 7,
          features: ["agents"],
          issuedAt: at,
          expiresAt: at + LICENSE_DAYS * DAY_MS,
          spaceKey,
          ...(nonce !== undefined ? { nonce } : {}),
        },
        over.seed ?? vyre.seed,
      ),
    );
  };
  const send: Send = async (path, req) => {
    sent.push({ path, req });
    lastNonce = req.nonce;
    return answer(req);
  };
  const act = createActivation({ keeper, kv, rootKey: ROOT, clock, send, seats: () => 7, version: "2.0.0" });
  return { clock, kv, keeper, sent, act, license, svc, answerWith: (f: typeof answer) => void (answer = f) };
}

const WORK = { cap: "notes.create", effects: "write" } as const;

test("activation sends exactly the code, the public key, the seat count and the version, signed by the Space key", async () => {
  const w = world();
  assert.deepEqual(await w.act.activate(CODE), { ok: true });
  const { path, req } = w.sent[0] ?? { path: "", req: {} as ActivationRequest };
  assert.equal(path, "activate");
  assert.deepEqual(Object.keys(req).sort(), ["code", "nonce", "seats", "sig", "spaceKey", "version"]);
  assert.match(req.nonce, /^[A-Za-z0-9_-]{16,64}$/, "a random number rides along");
  assert.deepEqual({ ...req, sig: "", nonce: "" }, { code: CODE, spaceKey: w.keeper.status().spaceKey, seats: 7, version: "2.0.0", nonce: "", sig: "" });
  assert.equal(ed25519Verify(req.spaceKey, requestBytes(req), req.sig), true);
  assert.equal(ed25519Verify(req.spaceKey, requestBytes({ ...req, seats: 8 }), req.sig), false, "the signature covers the seat count");
  for (const part of ["the license code", "the Space's public key", "how many people", "the Vyre version"])
    assert.ok(LICENSE_SENDS_LINE.includes(part), part);
});

test("a good activation installs the signed file and work starts", async () => {
  const w = world();
  assert.equal(w.keeper.gate(WORK).ok, false);
  assert.deepEqual(await w.act.activate(`  ${CODE}  `), { ok: true });
  assert.equal(w.keeper.gate(WORK).ok, true);
  assert.equal(w.keeper.status().state, "active");
  assert.equal(w.act.last()?.ok, true);
});

test("the saved code is sealed, and a code that looks wrong is never sent", async () => {
  const w = world();
  assert.equal((await w.act.activate("short")).ok, false);
  assert.equal(w.sent.length, 0);
  await w.act.activate(CODE);
  assert.equal([...w.kv.rows.values()].some((v) => v.includes(CODE)), false, "no stored value holds the code in the clear");
});

test("a refused code is explained and not kept", async () => {
  for (const reason of ["unknown_code", "code_in_use", "bad_request", "rate_limited", "revoked"] as const) {
    const w = world();
    w.answerWith(() => ({ kind: "refused", reason }));
    const o = await w.act.activate(CODE);
    assert.equal(o.ok, false);
    if (!o.ok) assert.equal(o.reason, reason);
    assert.equal(w.keeper.gate(WORK).ok, false, reason);
    w.clock.advance(30 * DAY_MS);
    assert.equal(await w.act.renewTick(), null, "a refused code was not saved, so nothing renews");
  }
});

test("a license the signer did not sign, or one for another Space, is not installed", async () => {
  const w = world();
  w.answerWith((req) => ({ kind: "license", file: w.license(req.spaceKey, { seed: other.seed }) }));
  const forged = await w.act.activate(CODE);
  assert.equal(forged.ok === false && forged.reason, "bad_file");
  w.answerWith(() => ({ kind: "license", file: w.license(ed25519Pair().pub) }));
  const wrong = await w.act.activate(CODE);
  assert.equal(wrong.ok === false && wrong.reason, "bad_file");
  assert.equal(w.keeper.gate(WORK).ok, false);
});

test("offline is reported, the Space keeps working, and the next try waits", async () => {
  const w = world();
  await w.act.activate(CODE);
  w.answerWith(() => Promise.reject(new Error("no route")));
  w.clock.advance((LICENSE_DAYS - 3) * DAY_MS);
  const o = await w.act.renewTick();
  assert.equal(o?.ok === false && o.reason, "offline");
  assert.equal(w.keeper.gate(WORK).ok, true, "still inside the license");
  assert.match(w.act.last()?.text ?? "", /try again on its own/);
  const n = w.sent.length;
  w.clock.advance(RETRY_GAP_MS - 1);
  assert.equal(await w.act.renewTick(), null);
  assert.equal(w.sent.length, n, "no hammering");
  w.clock.advance(2);
  w.answerWith((req) => ({ kind: "license", file: w.license(req.spaceKey) }));
  assert.deepEqual(await w.act.renewTick(), { ok: true });
});

test("long past its grace days a Space still asks, every hour, though its own clock has stopped there", async () => {
  const w = world();
  await w.act.activate(CODE);
  w.answerWith(() => Promise.reject(new Error("no route")));
  w.clock.advance((LICENSE_DAYS + GRACE_DAYS + 40) * DAY_MS);
  assert.equal((await w.act.renewTick())?.ok, false);
  assert.equal(w.keeper.status().state, "lapsed");
  w.clock.advance(3_600_000);
  assert.equal((await w.act.renewTick())?.ok, false, "an hour later it asks again");
  w.clock.advance(3_600_000);
  w.answerWith((req) => ({ kind: "license", file: w.license(req.spaceKey) }));
  assert.deepEqual(await w.act.renewTick(), { ok: true });
  assert.equal(w.keeper.status().state, "active");
});

test("a Space asks when it starts, however lately it last tried", async () => {
  const w = world();
  await w.act.activate(CODE);
  w.answerWith(() => Promise.reject(new Error("no route")));
  w.clock.advance((LICENSE_DAYS + 1) * DAY_MS);
  await w.act.renewTick();
  const n = w.sent.length;
  await w.act.renewTick({ starting: true });
  assert.equal(w.sent.length, n + 1);
});

test("renewal runs once a day, and at once in grace", async () => {
  const w = world();
  await w.act.activate(CODE);
  w.clock.advance(23 * 3_600_000);
  assert.equal(await w.act.renewTick(), null, "a file issued 23 hours ago is fresh");
  assert.equal(w.sent.filter((s) => s.path === "renew").length, 0);
  w.clock.advance(2 * 3_600_000);
  assert.deepEqual(await w.act.renewTick(), { ok: true }, "25 hours old, so due");
  assert.equal(w.sent.filter((s) => s.path === "renew").length, 1);
  assert.equal(w.keeper.current()?.expiresAt, w.clock.now() + LICENSE_DAYS * DAY_MS);
  const w2 = world();
  await w2.act.activate(CODE);
  w2.answerWith(() => Promise.reject(new Error("down")));
  w2.clock.advance((LICENSE_DAYS + 2) * DAY_MS);
  assert.equal((await w2.act.renewTick())?.ok, false, "in grace it keeps asking");
  assert.equal(w2.keeper.gate(WORK).ok, true);
});

test("a Space that was never given a code never calls Vyre", async () => {
  const w = world();
  w.clock.advance(100 * DAY_MS);
  assert.equal(await w.act.renewTick(), null);
  assert.equal(w.sent.length, 0);
});

test("a saved code that no longer opens is said plainly, not skipped", async () => {
  const w = world();
  await w.act.activate(CODE);
  w.kv.set("license.code", "{}");
  w.clock.advance(RETRY_GAP_MS + 1);
  const o = await w.act.renewTick();
  assert.equal(o?.ok === false && o.reason, "code_lost");
  assert.match(w.act.last()?.text ?? "", /Enter the code again/);
});

test("Vyre's signed cancellation stops work at once, with no grace, and only this license", async () => {
  const w = world();
  await w.act.activate(CODE);
  const first = w.keeper.current();
  assert.ok(first);
  const key = w.keeper.status().spaceKey;
  const record = (id: string, spaceKey: string, seed = vyre.seed) => signRevocation({ id, spaceKey, at: w.clock.now() }, seed);
  assert.equal(w.keeper.revoke(record(first.id, key, other.seed)), false, "signed by someone else");
  assert.equal(w.keeper.revoke(record(first.id, ed25519Pair().pub)), false, "for another Space");
  assert.equal(w.keeper.revoke("nonsense"), false);
  assert.equal(w.keeper.gate(WORK).ok, true, "forged cancellations changed nothing");
  w.answerWith(() => ({ kind: "revoked", record: record(first.id, key) }));
  w.clock.advance((LICENSE_DAYS - 2) * DAY_MS);
  const o = await w.act.renewTick();
  assert.equal(o?.ok === false && o.reason, "revoked");
  const refused = w.keeper.gate(WORK);
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.text, /cancelled/);
  assert.equal(w.keeper.gate({ cap: "records.export", effects: "read" }).ok, true, "exports still work");
  assert.equal(w.keeper.install(w.license(key, { id: first.id })).ok, false, "the cancelled license cannot be put back");
  assert.equal(w.keeper.install(w.license(key, { id: "lic_new" })).ok, true, "paying again is a new license");
  assert.equal(w.keeper.gate(WORK).ok, true);
});

test("a cancellation is remembered across a restart", async () => {
  const w = world();
  await w.act.activate(CODE);
  const first = w.keeper.current();
  assert.ok(first);
  const key = w.keeper.status().spaceKey;
  w.keeper.revoke(signRevocation({ id: first.id, spaceKey: key, at: w.clock.now() }, vyre.seed));
  const again = createLicenseKeeper({ kv: w.kv, rootKey: ROOT, clock: w.clock, vyrePublicKey: vyre.pub });
  assert.equal(again.gate(WORK).ok, false);
});

test("a Space whose clock woke a year ahead recovers on its next online renewal, because Vyre's signed time outranks the clock", async () => {
  const w = world();
  const real = w.clock.now();
  await w.act.activate(CODE);
  w.clock.advance(400 * DAY_MS);
  assert.equal(w.keeper.status().state, "lapsed", "the jump reads as a lapse");
  w.answerWith((req) => ({ kind: "license", file: w.license(req.spaceKey) }));
  w.svc.now = real + 2 * DAY_MS;
  w.clock.advance(RETRY_GAP_MS);
  assert.deepEqual(await w.act.renewTick(), { ok: true });
  assert.equal(w.keeper.status().state, "active");
  assert.equal(w.keeper.gate({ cap: "tasks.create", effects: "write", caller: "agent" }).ok, true);
});

test("an old signed file replayed from the network revives nothing: only the file that carries the number just sent is accepted", async () => {
  const w = world();
  let first = "";
  w.answerWith((req) => ({ kind: "license", file: (first = w.license(req.spaceKey)) }));
  await w.act.activate(CODE);
  const held = w.keeper.current();
  w.clock.advance((LICENSE_DAYS + GRACE_DAYS + 20) * DAY_MS);
  assert.equal(w.keeper.status().state, "lapsed");
  w.answerWith(() => ({ kind: "license", file: first }));
  w.clock.advance(RETRY_GAP_MS);
  const o = await w.act.renewTick();
  assert.equal(o?.ok === false && o.reason, "bad_file");
  assert.equal(w.keeper.status().state, "lapsed", "the replay did not bring it back");
  assert.equal(w.keeper.current()?.issuedAt, held?.issuedAt);
});

test("a code typed while Vyre cannot be reached promises nothing: the code is not kept, so nothing tries again", async () => {
  const w = world();
  w.answerWith(() => Promise.reject(new Error("no route")));
  const o = await w.act.activate(CODE);
  assert.equal(o.ok === false && o.text, "Vyre could not be reached. Nothing changed. Try again in a moment.");
  assert.equal(await w.act.renewTick(), null);
});

test("a clock set far ahead, one renewal, and set back does not stop the license's time: it still ends", async () => {
  const w = world();
  let running = 0;
  w.clock.monotonic = () => running;
  const real = w.clock.now();
  w.clock.advance(4000 * DAY_MS);
  w.svc.now = real;
  await w.act.activate(CODE);
  w.clock.set(real);
  assert.equal(w.keeper.status().state, "active");
  // 400 days with the server running and Vyre not heard from
  running += 400 * DAY_MS;
  w.clock.advance(400 * DAY_MS);
  assert.equal(w.keeper.status().state, "lapsed", "time counts on from Vyre's signed time, whatever the computer's clock says");
});
