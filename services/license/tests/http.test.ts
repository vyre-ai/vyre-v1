// Slice 4: the HTTP face, and the whole path from a Space to the service and back, over loopback.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { createTestClock } from "../../../kernel/src/clock/index.ts";
import { ed25519Pair, ed25519Sign } from "../../../kernel/src/seal/index.ts";
import { requestBytes } from "../../../kernel/src/license/file.ts";
import { createLicenseKeeper } from "../../../kernel/src/license/keeper.ts";
import type { KeyValue } from "../../../kernel/src/license/keys.ts";
import { createActivation } from "../../../host/src/license-activate.ts";
import { createLicenseSend } from "../../../host/src/license-client.ts";
import { createHandler } from "../src/handler.ts";
import { createService } from "../src/service.ts";
import { openStore } from "../src/store.ts";
import { publicOfSeed, SigningKeyError } from "../src/keys.ts";

const vyre = ed25519Pair();
const ADMIN = "a".repeat(40);

async function run() {
  const clock = createTestClock();
  const logs: string[] = [];
  const svc = createService({ store: openStore(":memory:"), clock, signingSeed: vyre.seed });
  const handler = createHandler({ service: svc, adminToken: ADMIN, trustProxy: false, log: (l) => void logs.push(l), now: clock.now });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  const post = (path: string, body: unknown, token?: string) =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { clock, logs, svc, base, post, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

test("the admin routes need the token, and a wrong one is counted", async () => {
  const w = await run();
  try {
    assert.equal((await w.post("/admin/issue", { customer: "A", seats: 1 })).status, 401);
    assert.equal((await w.post("/admin/issue", { customer: "A", seats: 1 }, "b".repeat(40))).status, 401);
    assert.equal((await fetch(w.base + "/admin/licenses")).status, 401);
    const ok = await w.post("/admin/issue", { customer: "A", seats: 1 }, ADMIN);
    assert.equal(ok.status, 200);
    const j = (await ok.json()) as { id: string; code: string };
    assert.match(j.code, /^[A-Z2-9-]+$/);
    for (let i = 0; i < 12; i++) await w.post("/admin/issue", {}, "c".repeat(40));
    assert.equal((await w.post("/admin/issue", { customer: "A", seats: 1 }, ADMIN)).status, 429, "guessing the token is limited");
  } finally {
    await w.close();
  }
});

test("support asks for a hand file of a year, and a period that makes no sense is turned down", async () => {
  const w = await run();
  try {
    const { id } = (await (await w.post("/admin/issue", { customer: "A", seats: 20 }, ADMIN)).json()) as { id: string };
    const spaceKey = ed25519Pair().pub;
    const days = async (body: Record<string, unknown>): Promise<number> => {
      const r = await w.post("/admin/file", { id, spaceKey, ...body }, ADMIN);
      assert.equal(r.status, 200);
      const file = JSON.parse(((await r.json()) as { license: string }).license) as { body?: { expiresAt: number }; expiresAt?: number };
      return ((file.body ?? file).expiresAt! - w.clock.now()) / 86_400_000;
    };
    assert.equal(await days({}), 30);
    assert.equal(await days({ days: 365 }), 365);
    for (const bad of ["365", 0, 1101, 2.5, null]) assert.equal((await w.post("/admin/file", { id, spaceKey, days: bad }, ADMIN)).status, 400, String(bad));
  } finally {
    await w.close();
  }
});

test("a Space activates and renews through the real client and the real service, and a cancelled license stops it", async () => {
  const w = await run();
  try {
    const issued = (await (await w.post("/admin/issue", { customer: "Acme", seats: 5, features: ["agents"] }, ADMIN)).json()) as { id: string; code: string };
    const rows = new Map<string, string>();
    const kv: KeyValue = { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
    const keeper = createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock: w.clock, vyrePublicKey: vyre.pub });
    const send = createLicenseSend({ baseUrl: w.base, fetch: async (url, init) => fetch(url, init) });
    const act = createActivation({ keeper, kv, clock: w.clock, rootKey: "r".repeat(32), send, seats: () => 3, version: "2.0.0" });
    const work = { cap: "notes.create", effects: "write" } as const;
    assert.equal(keeper.gate(work).ok, false);
    assert.deepEqual(await act.activate(issued.code), { ok: true });
    assert.equal(keeper.gate(work).ok, true);
    assert.equal(keeper.current()?.customer, "Acme");
    w.clock.advance(25 * 3_600_000);
    assert.deepEqual(await act.renewTick(), { ok: true });
    assert.ok((keeper.current()?.expiresAt ?? 0) > w.clock.now() + 29 * 86_400_000);
    assert.equal((await w.post("/admin/revoke", { id: issued.id }, ADMIN)).status, 200);
    w.clock.advance(25 * 3_600_000);
    const o = await act.renewTick();
    assert.equal(o?.ok === false && o.reason, "revoked");
    assert.equal(keeper.gate(work).ok, false, "work stops at once");
    assert.equal(keeper.gate({ cap: "records.export", effects: "read" }).ok, true);
    const all = (await (await fetch(w.base + "/admin/licenses", { headers: { authorization: `Bearer ${ADMIN}` } })).json()) as { licenses: Array<{ revoked: boolean }> };
    assert.equal(all.licenses[0]?.revoked, true);
    const every = w.logs.join("\n");
    for (const secret of [issued.code, vyre.seed, ADMIN, keeper.status().spaceKey]) assert.equal(every.includes(secret), false, "no secret in the log");
  } finally {
    await w.close();
  }
});

test("odd requests are refused and cannot crash the service", async () => {
  const w = await run();
  try {
    assert.equal((await w.post("/v1/activate", "not json")).status, 400);
    assert.equal((await w.post("/v1/activate", { pad: "x".repeat(5000) })).status, 400, "over the size limit");
    assert.equal((await fetch(w.base + "/v1/activate")).status, 404, "GET is not a route");
    assert.equal((await fetch(w.base + "/nope")).status, 404);
    assert.equal((await fetch(w.base + "/healthz")).status, 200);
    assert.equal((await w.post("/v1/activate", {})).status, 400);
    assert.equal((await fetch(w.base + "/healthz")).status, 200, "still up");
  } finally {
    await w.close();
  }
});

test("a request over the size limit is refused even when everything else in it is right", async () => {
  const w = await run();
  try {
    const { code } = (await (await w.post("/admin/issue", { customer: "A", seats: 1 }, ADMIN)).json()) as { code: string };
    const k = ed25519Pair();
    const f = { code, spaceKey: k.pub, seats: 1, version: "2.0.0", nonce: "NONCE0123456789abcdef" };
    const good = { ...f, sig: ed25519Sign(k.seed, requestBytes(f)) };
    assert.equal((await w.post("/v1/activate", { ...good, pad: "x".repeat(10) })).status, 200, "the same request, small");
    assert.equal((await w.post("/v1/activate", { ...good, pad: "x".repeat(5000) })).status, 400);
  } finally {
    await w.close();
  }
});

test("the signing seed is checked at start and never put in an error", () => {
  assert.equal(publicOfSeed(vyre.seed), vyre.pub);
  for (const bad of [undefined, "", "short", "!".repeat(43)])
    assert.throws(() => publicOfSeed(bad), (e: unknown) => e instanceof SigningKeyError && !String(e.message).includes(vyre.seed));
});
