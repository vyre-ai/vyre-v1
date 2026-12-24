// license.status, license.activate and license.install: the three calls Settings uses, over the real keeper and activation
// through the host's seam (host/src/seams/license.ts), with a stand-in for Vyre's service.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../../kernel/src/clock/index.ts";
import { ed25519Pair } from "../../../kernel/src/seal/index.ts";
import { DAY_MS, LICENSE_DAYS, encodeLicense, signLicense } from "../../../kernel/src/license/file.ts";
import { createLicenseKeeper } from "../../../kernel/src/license/keeper.ts";
import { createActivation, LICENSE_SENDS_LINE } from "../../../host/src/license-activate.ts";
import type { Reply } from "../../../host/src/license-activate.ts";
import { createLicenseHost } from "../../../host/src/seams/license.ts";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { activate, configureLicense, install, status } from "../handlers/license.ts";

const vyre = ed25519Pair();
const ctx = { trace: { traceId: "trc_test", spanId: "s" } } as never;
const CODE = "ABCD-EFGH-IJKL-MNOP";

function space() {
  const clock = createTestClock();
  const rows = new Map<string, string>();
  const kv = { get: (k: string) => rows.get(k) ?? null, set: (k: string, v: string) => void rows.set(k, v) };
  const keeper = createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock, vyrePublicKey: vyre.pub });
  let reply: (spaceKey: string, nonce: string) => Reply | Promise<Reply> = (spaceKey, nonce) => ({ kind: "license", file: file(spaceKey, vyre.seed, nonce) });
  const file = (spaceKey: string, seed = vyre.seed, nonce?: string): string => {
    const at = clock.now();
    return encodeLicense(
      signLicense(
        { id: "lic_1", space: "spc_a", customer: "Acme", seats: 5, features: ["agents"], issuedAt: at, expiresAt: at + LICENSE_DAYS * DAY_MS, spaceKey, ...(nonce ? { nonce } : {}) },
        seed,
      ),
    );
  };
  const activation = createActivation({ keeper, clock, kv, rootKey: "r".repeat(32), send: async (_p, req) => reply(req.spaceKey, req.nonce), seats: () => 2, version: "2.0.0" });
  configureLicense(createLicenseHost({ keeper, activation }));
  return { clock, keeper, file, answer: (f: typeof reply) => void (reply = f) };
}

afterEach(() => configureLicense(null));

const failed = async (p: Promise<unknown>): Promise<VyreErr> => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof VyreErr || (e as { error?: unknown }).error !== undefined, "a typed error");
    return e as VyreErr;
  }
  throw new Error("expected the call to fail");
};

test("status of a new Space says it has no license, shows the Space key and says what activation sends", async () => {
  const s = space();
  const r = (await status(ctx, {})) as Record<string, unknown>;
  assert.equal(r["state"], "none");
  assert.equal(r["spaceKey"], s.keeper.status().spaceKey);
  assert.equal(r["sends"], LICENSE_SENDS_LINE);
  assert.match(String(r["notice"]), /no Vyre license yet/);
  assert.equal("customer" in r, false);
});

test("a good code activates, and status then shows who it is for and when it ends", async () => {
  const s = space();
  assert.deepEqual(await activate(ctx, { code: CODE }), { state: "active" });
  const r = (await status(ctx, {})) as Record<string, unknown>;
  assert.equal(r["state"], "active");
  assert.equal(r["customer"], "Acme");
  assert.equal(r["seats"], 5);
  assert.equal(r["expiresAt"], s.clock.now() + LICENSE_DAYS * DAY_MS);
  assert.equal("notice" in r, false);
  assert.equal((r["lastTry"] as { ok: boolean }).ok, true);
});

test("a refused code is a plain error with Vyre's words, and offline is told apart", async () => {
  const s = space();
  s.answer(() => ({ kind: "refused", reason: "unknown_code" }));
  const e = await failed(activate(ctx, { code: CODE }));
  assert.equal(e.error.code, "validation.precondition_failed");
  assert.match(e.error.message, /does not know that license code/);
  s.answer(() => Promise.reject(new Error("down")));
  const off = await failed(activate(ctx, { code: CODE }));
  assert.equal(off.error.code, "provider.network");
  assert.match(off.error.message, /could not be reached/);
});

test("an uploaded file installs when it is Vyre's and for this Space, and is refused in plain words when not", async () => {
  const s = space();
  const key = s.keeper.status().spaceKey;
  const forged = await failed(install(ctx, { file: s.file(key, ed25519Pair().seed) }));
  assert.match(forged.error.message, /not signed by Vyre/);
  const wrong = await failed(install(ctx, { file: s.file(ed25519Pair().pub) }));
  assert.match(wrong.error.message, /different Space/);
  assert.equal(((await status(ctx, {})) as { state: string }).state, "none", "nothing changed");
  assert.deepEqual(await install(ctx, { file: s.file(key) }), { state: "active" });
});

test("with no drivers the calls say the license is not set up, never a crash", async () => {
  configureLicense(null);
  for (const run of [() => status(ctx, {}), () => activate(ctx, { code: CODE }), () => install(ctx, { file: "{}" })]) {
    const e = await failed(run());
    assert.equal(e.error.code, "internal.unavailable");
  }
});

test("the three calls are declared with the authority the design gives them", async () => {
  const { registry } = await import("../../../generated/registry.ts");
  const caps = registry.capabilities as unknown as Array<{ name: string; effects: string; permission: string | null; level: string; audit?: string }>;
  const by = (n: string) => caps.find((c) => c.name === n);
  assert.equal(by("license.status")?.effects, "read");
  assert.equal(by("license.status")?.permission, null);
  for (const n of ["license.activate", "license.install"]) {
    assert.equal(by(n)?.effects, "write", n);
    assert.equal(by(n)?.permission, "server.update", n);
    assert.equal(by(n)?.level, "manage", n);
    assert.equal(by(n)?.audit, "always", n);
  }
});

test("an upgraded Space\x27s 30 days are told to someone who can update the server, and to nobody else", async () => {
  const s = space();
  s.keeper.cameFrom(true);
  const as = (effect: "allow" | "deny") => ({ trace: { traceId: "trc_test", spanId: "s" }, space: "spc_a", authorize: () => ({ effect }) }) as never;
  const owner = (await status(as("allow"), {})) as Record<string, unknown>;
  assert.match(String(owner["notice"]), /came from Vyre 1/);
  assert.equal(owner["graceDaysLeft"], 30);
  const member = (await status(as("deny"), {})) as Record<string, unknown>;
  assert.equal("notice" in member, false);
  assert.equal("graceDaysLeft" in member, false);
});
