// M-4: an `unknown` cost row says money may have been spent, so only a request that spends can leave one (a run start, an actor or task call, a completion): a POST to the spending paths of the table. A read (a
// dataset GET, a run list, `/v2/acts`) never does, however many there are. Apify's `usageTotalUsd` can still grow a little after SUCCEEDED (L-5): the first record of (tool, key) wins and a later figure is dropped.
import test from "node:test";
import assert from "node:assert/strict";
import { setKeyUseSink } from "../src/egress-ledger.ts";
import { PRICES, costOf, scanner, setSpendSink } from "../src/egress-meter.ts";
import type { SpendEntry } from "../src/egress-meter.ts";
import { VALUE, request, rig } from "./edge-helpers.ts";

setKeyUseSink(() => undefined);

const answer = (host: string, req: { method: string; path: string }) => {
  const price = PRICES[host]!;
  const body = Buffer.from(JSON.stringify({ id: "x1", data: { id: "x1", status: "SUCCEEDED" } }));
  const look = scanner(price);
  look.feed(body);
  return costOf(host, req, 200, { "content-type": "application/json" }, { whole: body, scanned: look.result() });
};

test("1,000 reads of a table host leave no row, whatever the answer lacks", () => {
  const reads = [
    { method: "GET", path: "/v2/datasets/abc/items?limit=100" },
    { method: "GET", path: "/v2/actor-runs?limit=10" },
    { method: "GET", path: "/v2/acts" },
    { method: "GET", path: "/v2/acts/user~scraper/runs" },
    { method: "HEAD", path: "/v2/acts" },
    { method: "POST", path: "/v2/datasets/abc/items" },
    { method: "POST", path: "/v2/acts/user~scraper" },
  ];
  let rows = 0;
  for (let i = 0; i < 1000; i++) if (answer("api.apify.com", reads[i % reads.length]!) !== null) rows++;
  assert.equal(rows, 0);
  assert.equal(answer("api.perplexity.ai", { method: "GET", path: "/chat/completions" }), null);
});

test("a call that spends and whose figure cannot be read is an unknown row", () => {
  for (const path of [
    "/v2/acts/user~scraper/runs",
    "/v2/acts/user~scraper/runs?memory=512",
    "/v2/acts/user~scraper/run-sync",
    "/v2/acts/user~scraper/run-sync-get-dataset-items",
    "/v2/actor-tasks/t1/runs",
  ])
    assert.equal(answer("api.apify.com", { method: "POST", path })?.unknown, true, path);
  assert.equal(answer("api.perplexity.ai", { method: "POST", path: "/chat/completions" })?.unknown, true);
});

test("through the proxy: reads leave no row and no missed event; the same answer to a spending call leaves one", async () => {
  const g = await rig(["api.apify.com"]);
  const rows: SpendEntry[] = [];
  setSpendSink((e) => {
    rows.push(e);
  });
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    for (const path of ["/v2/datasets/d1/items?limit=5", "/v2/acts", "/v2/actor-runs?limit=3"])
      for (let i = 0; i < 10; i++)
        await request(g.port, "api.apify.com", g.edge.ca.pem, { path, headers: { authorization: `Bearer ${ph}` } });
    await new Promise((r) => setTimeout(r, 40));
    assert.deepEqual(rows, []);
    assert.equal(g.events.filter((e) => e.secret?.action === "metering_missed").length, 0);
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs?nofig",
      headers: { authorization: `Bearer ${ph}` },
      body: "{}",
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.unknown, true);
    assert.equal(g.events.filter((e) => e.secret?.action === "metering_missed").length, 1);
  } finally {
    setSpendSink(null);
    await g.close();
  }
});

test("L-5: a figure that grows after SUCCEEDED is dropped; the first record of (tool, key) wins", () => {
  const seen = new Map<string, SpendEntry>();
  const sink = (e: SpendEntry) => {
    const k = `${e.tool}\u0000${e.key}`;
    if (!seen.has(k)) seen.set(k, e);
  };
  for (const usd of [0.0123, 0.0131]) {
    const body = Buffer.from(JSON.stringify({ data: { id: "run9", status: "SUCCEEDED", usageTotalUsd: usd } }));
    const look = scanner(PRICES["api.apify.com"]!);
    look.feed(body);
    const c = costOf(
      "api.apify.com",
      { method: "GET", path: "/v2/actor-runs/run9" },
      200,
      {},
      { whole: body, scanned: look.result() },
    )!;
    sink({ tool: "api.apify.com", costMicros: c.micros, estimated: c.estimated, ...(c.key ? { key: c.key } : {}) });
  }
  assert.equal(seen.size, 1);
  assert.equal([...seen.values()][0]!.costMicros, 12_300);
});
