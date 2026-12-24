// What a paid API cost, read at the edge (egress-meter.ts): the provider's own figure in the answer, in the chat the use was for, recorded once a run is over and keyed by the provider's own id so that a
// unique (tool, key) downstream stops every repeat for good. Nothing for a host the table does not name, a request that used no key, an answer that is not 2xx, a run still going, or a figure of zero. The
// agent supplies no price. Answers are shaped as Apify's run object and Perplexity's chat completion are.
import test from "node:test";
import assert from "node:assert/strict";
import { setKeyUseSink } from "../src/egress-ledger.ts";
import { PRICES, setSpendSink } from "../src/egress-meter.ts";
import type { SpendEntry } from "../src/egress-meter.ts";
import { OTHER, VALUE, request, rig } from "./edge-helpers.ts";

setKeyUseSink(() => undefined);

const APIFY_RUN = "HG7ML7M8z78YcAPEB";

/** What engine.spend.record_tool does with a key: a (tool, key) is recorded once; a row with no key is recorded each time. */
function uniqueSink(rows: SpendEntry[]): (e: SpendEntry) => void {
  const seen = new Set<string>();
  return (e) => {
    if (e.key !== undefined) {
      const id = `${e.tool}\u0000${e.key}`;
      if (seen.has(id)) return;
      seen.add(id);
    }
    rows.push(e);
  };
}

async function metered(
  hosts: string[],
  fn: (g: Awaited<ReturnType<typeof rig>>, spent: SpendEntry[], all: SpendEntry[]) => Promise<void>,
): Promise<void> {
  const g = await rig(hosts);
  const spent: SpendEntry[] = [];
  const all: SpendEntry[] = [];
  const once = uniqueSink(spent);
  setSpendSink((e) => {
    all.push(e);
    once(e);
  });
  try {
    await fn(g, spent, all);
  } finally {
    setSpendSink(null);
    await g.close();
  }
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

test("an Apify run's own usage is recorded in dollars as micros, keyed by the run id, in the chat the key was used for, as the provider's figure", async () => {
  await metered(["api.apify.com"], async (g, spent) => {
    g.edge.context.threadId = "thr_demo";
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    const r = await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: { authorization: `Bearer ${ph}`, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(r.status, 201);
    await settle();
    assert.deepEqual(spent, [
      { tool: "api.apify.com", costMicros: 12_300, estimated: false, key: APIFY_RUN, threadId: "thr_demo" },
    ]);
  });
});

test("a Perplexity completion's total cost is recorded, keyed by the completion id", async () => {
  await metered(["api.perplexity.ai"], async (g, spent) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.perplexity.ai"] });
    await request(g.port, "api.perplexity.ai", g.edge.ca.pem, {
      method: "POST",
      path: "/chat/completions",
      headers: { authorization: `Bearer ${ph}`, "content-type": "application/json" },
      body: "{}",
    });
    await settle();
    assert.deepEqual(spent, [
      { tool: "api.perplexity.ai", costMicros: 5_080, estimated: false, key: "3c90c3cc-0d44-4b50-8888-8dd25736052a" },
    ]);
  });
});

test("a host the table does not name records nothing, even when its answer carries a cost", async () => {
  await metered(["api.example.com"], async (g, spent, all) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    await request(g.port, "api.example.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: { "x-api-key": ph },
    });
    await request(g.port, "api.example.com", g.edge.ca.pem, {
      method: "POST",
      path: "/chat/completions",
      headers: { "x-api-key": ph },
    });
    await settle();
    assert.deepEqual(all, []);
    assert.equal(PRICES["api.example.com"], undefined);
  });
});

test("nothing is recorded for a request that used no key, a figure of zero, or an answer that is not 2xx", async () => {
  await metered(["api.apify.com"], async (g, _spent, all) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    const other = g.edge.attach({ itemId: "vit_b", value: OTHER, hosts: ["other.example.com"] });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: { "x-api-key": "no-placeholder-here" },
    });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: { "x-api-key": other },
    });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs?zero",
      headers: { "x-api-key": ph },
    });
    const bad = await request(g.port, "api.apify.com", g.edge.ca.pem, {
      path: "/answer-not-ok",
      headers: { "x-api-key": ph },
    });
    assert.equal(bad.status, 402);
    await settle();
    assert.deepEqual(all, []);
  });
});

test("the process cannot say what a call cost: a price in a header or a body of the request changes nothing", async () => {
  await metered(["api.apify.com"], async (g, spent) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: {
        authorization: `Bearer ${ph}`,
        "content-type": "application/json",
        "x-cost-usd": "0",
        "x-usage-total-usd": "0",
        "x-vyre-cost": "0",
      },
      body: JSON.stringify({ usageTotalUsd: 0, cost: 0 }),
    });
    await settle();
    assert.equal(spent.length, 1);
    assert.equal(spent[0]!.costMicros, 12_300, "the provider's figure, not the request's");
  });
});

test("a sink that fails does not touch the answer", async () => {
  const g = await rig(["api.apify.com"]);
  setSpendSink(async () => {
    throw new Error("the money could not be recorded");
  });
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    const r = await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: { authorization: `Bearer ${ph}`, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(r.status, 201);
    await settle();
  } finally {
    setSpendSink(null);
    await g.close();
  }
});

test("a finished run read three times sends the same row each time, with its run id as the key, so the unique (tool, key) records it once", async () => {
  await metered(["api.apify.com"], async (g, spent, all) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    for (let i = 0; i < 3; i++)
      await request(g.port, "api.apify.com", g.edge.ca.pem, {
        path: `/v2/actor-runs/${APIFY_RUN}`,
        headers: { authorization: `Bearer ${ph}` },
      });
    await settle();
    assert.equal(all.length, 3, "each read sends the row");
    assert.deepEqual(new Set(all.map((e) => JSON.stringify(e))).size, 1, "the same row, with the same key");
    assert.deepEqual(
      spent.map((e) => e.costMicros),
      [12_300],
      "recorded once",
    );
  });
});

test("two proxies reading the same finished run record it once", async () => {
  const rows: SpendEntry[] = [];
  setSpendSink(uniqueSink(rows));
  const a = await rig(["api.apify.com"]);
  const b = await rig(["api.apify.com"]);
  try {
    for (const g of [a, b]) {
      const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
      await request(g.port, "api.apify.com", g.edge.ca.pem, {
        path: `/v2/actor-runs/${APIFY_RUN}`,
        headers: { authorization: `Bearer ${ph}` },
      });
    }
    await settle();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.key, APIFY_RUN);
  } finally {
    setSpendSink(null);
    await a.close();
    await b.close();
  }
});

test("a streamed answer, an answer too long to hold, and one served as text are read as they pass, and keyed by the provider's id", async () => {
  await metered(["api.apify.com", "api.perplexity.ai"], async (g, spent) => {
    const a = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    const p = g.edge.attach({ itemId: "vit_p", value: OTHER, hosts: ["api.perplexity.ai"] });
    const sse = await request(g.port, "api.perplexity.ai", g.edge.ca.pem, {
      path: "/chat/completions?stream",
      headers: { authorization: `Bearer ${p}` },
    });
    assert.match(sse.body, /\[DONE\]/, "the stream came through whole");
    const big = await request(g.port, "api.apify.com", g.edge.ca.pem, {
      path: "/big",
      headers: { authorization: `Bearer ${a}` },
    });
    assert.equal(big.body.length > 262_144, true);
    await request(g.port, "api.apify.com", g.edge.ca.pem, { path: "/text", headers: { authorization: `Bearer ${a}` } });
    await settle();
    assert.deepEqual(
      spent.map((e) => [e.tool, e.costMicros, e.estimated, e.key]),
      [
        ["api.perplexity.ai", 12_300, false, "s1"],
        ["api.apify.com", 500_000, false, "big"],
        ["api.apify.com", 250_000, false, "t"],
      ],
    );
  });
});

test("a run still going records nothing, also a long one; when it is over it records, keyed by its id", async () => {
  await metered(["api.apify.com"], async (g, spent, all) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      path: "/v2/actor-runs/r2",
      headers: { authorization: `Bearer ${ph}` },
    });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      path: "/big-running",
      headers: { authorization: `Bearer ${ph}` },
    });
    await settle();
    assert.deepEqual(all, [], "RUNNING: not final, nothing yet");
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      path: "/v2/actor-runs/r2?over",
      headers: { authorization: `Bearer ${ph}` },
    });
    await settle();
    assert.deepEqual(
      spent.map((e) => [e.costMicros, e.key]),
      [[30_000, "r2"]],
      "TIMED-OUT is over",
    );
  });
});

test("a table host that answers with a run over and no figure leaves a 'metering missed' event with its host and size, and an unknown row with no key", async () => {
  await metered(["api.apify.com"], async (g, spent) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs?nofig",
      headers: { "x-api-key": ph },
      body: "{}",
    });
    await settle();
    const missed = g.events.filter((e) => e.secret?.action === "metering_missed");
    assert.equal(missed.length, 1);
    assert.equal(missed[0]!.host, "api.apify.com");
    assert.ok(missed[0]!.secret!.bytes! > 0);
    assert.deepEqual(spent, [{ tool: "api.apify.com", costMicros: 0, estimated: true, unknown: true, key: "ns1" }]);
  });
});

test("an answer withheld because it returned the key was paid for, and its cost is recorded", async () => {
  await metered(["api.apify.com"], async (g, spent) => {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    const r = await request(g.port, "api.apify.com", g.edge.ca.pem, {
      path: "/leaky",
      headers: { "x-api-key": ph },
    }).catch(() => null);
    assert.equal(r === null || r.cut || r.status === 502, true, "the answer was not passed on");
    await settle();
    assert.deepEqual(
      spent.map((e) => [e.costMicros, e.key]),
      [[20_000, "lk"]],
    );
  });
});

test("when the cost cannot be recorded the proxy says so in its own record", async () => {
  const g = await rig(["api.apify.com"]);
  setSpendSink(async () => {
    throw new Error("the money could not be recorded");
  });
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.apify.com"] });
    await request(g.port, "api.apify.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v2/acts/user~scraper/runs",
      headers: { authorization: `Bearer ${ph}`, "content-type": "application/json" },
      body: "{}",
    });
    await settle();
    assert.deepEqual(
      g.events.filter((e) => e.secret?.action === "spend_unrecorded").map((e) => [e.host, e.secret!.itemId]),
      [["api.apify.com", "vit_a"]],
    );
  } finally {
    setSpendSink(null);
    await g.close();
  }
});

test("every row of the table names its source and the documentation that says so", () => {
  for (const [host, row] of Object.entries(PRICES)) {
    assert.match(host, /^[a-z0-9.-]+\.[a-z]+$/, host);
    assert.ok(row.source.length > 20, `${host} has a source`);
    assert.match(row.url, /^https:\/\/[a-z0-9.-]+\/\S+$/, `${host} has a documentation address`);
    assert.ok(row.reported !== undefined || row.perRequestMicros !== undefined, `${host} prices something`);
  }
});
