// A license service that is there but wrong (a 404 page, a parking page, a bad certificate) is the same to a Space as no
// network: the license it holds runs its full term and grace, and nothing about it is cut short.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../../kernel/src/clock/index.ts";
import { ed25519Pair } from "../../../kernel/src/seal/index.ts";
import { DAY_MS } from "../../../kernel/src/license/file.ts";
import { createLicenseKeeper } from "../../../kernel/src/license/keeper.ts";
import type { KeyValue } from "../../../kernel/src/license/keys.ts";
import { createService } from "../src/service.ts";
import { openStore } from "../src/store.ts";
import { createActivation, FAILURE_LINES } from "../../../host/src/license-activate.ts";
import { createLicenseSend } from "../../../host/src/license-client.ts";
import type { LicenseFetch } from "../../../host/src/license-client.ts";

const page = (status: number, text: string): LicenseFetch => async () => ({ status, text: async () => text });
const WRONG: Record<string, LicenseFetch> = {
  "a 404 page": page(404, "<!doctype html><h1>Not found</h1>"),
  "a 404 in JSON": page(404, JSON.stringify({ error: "not_found" })),
  "a parking page": page(200, "<html>This domain is for sale</html>"),
  "an empty answer": page(200, ""),
  "the word null": page(200, "null"),
  "a gateway error": page(502, "bad gateway"),
  "a bad certificate": async () => {
    throw new TypeError("fetch failed: CERT_HAS_EXPIRED");
  },
};

function space() {
  const vyre = ed25519Pair();
  const clock = createTestClock();
  const svc = createService({ store: openStore(":memory:"), clock, signingSeed: vyre.seed });
  const rows = new Map<string, string>();
  const kv: KeyValue = { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
  const keeper = createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock, vyrePublicKey: vyre.pub });
  let net: LicenseFetch = async (url, init) => {
    const a = svc.ask(url.endsWith("/activate") ? "activate" : "renew", JSON.parse(init.body), "10.0.0.1");
    return { status: a.status, text: async () => JSON.stringify(a.body) };
  };
  let asked = 0;
  const send = createLicenseSend({ baseUrl: "https://license.example", fetch: (url, init) => (asked++, net(url, init)) });
  const act = createActivation({ keeper, kv, clock, rootKey: "r".repeat(32), send, seats: () => 3, version: "2.0.0" });
  const work = () => keeper.gate({ cap: "notes.create", effects: "write" }).ok;
  return { clock, svc, keeper, act, work, asked: () => asked, breakTo: (f: LicenseFetch) => void (net = f) };
}

for (const [name, broken] of Object.entries(WRONG)) {
  test(`with ${name} at the service, an activated Space runs its full term and grace`, async () => {
    const s = space();
    const { code } = s.svc.issue({ customer: "Acme", seats: 20 });
    assert.deepEqual(await s.act.activate(code), { ok: true });
    s.breakTo(broken);
    const seen: Record<number, string> = {};
    for (let hour = 1; hour <= 46 * 24; hour++) {
      s.clock.advance(3_600_000);
      await s.act.renewTick();
      if (hour % 24 === 0) seen[hour / 24] = s.keeper.status().state;
    }
    assert.deepEqual([seen[29], seen[31], seen[43], seen[45]], ["active", "grace", "grace", "lapsed"]);
    assert.equal(s.act.last()?.text, FAILURE_LINES.offline);
    assert.equal(s.work(), false);
  });
}

test("a Space running from a hand file never asks the service, whatever is at its address", async () => {
  const s = space();
  const { id } = s.svc.issue({ customer: "Acme", seats: 20 });
  assert.equal(s.keeper.install(s.svc.fileFor(id, s.keeper.status().spaceKey, 365) ?? "").ok, true);
  for (let day = 1; day <= 364; day++) {
    s.clock.advance(DAY_MS);
    assert.equal(await s.act.renewTick({ starting: true }), null);
  }
  assert.equal(s.asked(), 0);
  assert.equal(s.keeper.status().state, "active");
  assert.equal(s.work(), true);
});

test("a long hand file given to a Space that once used a code stays while the service is out of reach", async () => {
  const s = space();
  const { id, code } = s.svc.issue({ customer: "Acme", seats: 20 });
  assert.deepEqual(await s.act.activate(code), { ok: true });
  s.breakTo(WRONG["a bad certificate"]!);
  s.clock.advance(20 * DAY_MS);
  assert.equal(s.keeper.install(s.svc.fileFor(id, s.keeper.status().spaceKey, 365) ?? "").ok, true);
  for (let day = 1; day <= 300; day++) {
    s.clock.advance(DAY_MS);
    await s.act.renewTick();
  }
  assert.equal(s.keeper.status().state, "active");
  assert.ok(s.asked() > 300, "it keeps trying, and the failures change nothing");
});
