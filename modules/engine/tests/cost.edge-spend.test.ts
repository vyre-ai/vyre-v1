// What the sandbox's proxy records (sandbox/src/egress-meter.ts) through the real engine.spend.record_tool, as the host's sink does it (host/src/seams/engine-session.ts): the host's own service calls it, an unknown
// row is kept with no amount and adds to no total, a (tool, key) is one row however often it is sent, and a read leaves nothing to send.
import test from "node:test";
import assert from "node:assert/strict";
import { byProject, forgetProjects, recordToolCost } from "../handlers/cost.ts";
import { harness } from "../fixtures/harness.ts";
import { PRICES, costOf, scanner } from "../../../sandbox/src/egress-meter.ts";
import type { EngineCtx } from "../projections.ts";

const HOST = { kind: "service" as const, id: "svc_host" };

function entries(): Array<Parameters<typeof recordToolCost>[1]> {
  const out: Array<Parameters<typeof recordToolCost>[1]> = [];
  const send = (method: string, path: string, doc: unknown): void => {
    const body = Buffer.from(JSON.stringify(doc));
    const look = scanner(PRICES["api.apify.com"]!);
    look.feed(body);
    const c = costOf("api.apify.com", { method, path }, 200, {}, { whole: body, scanned: look.result() });
    if (c)
      out.push({
        tool: "api.apify.com",
        costMicros: c.micros,
        estimated: c.estimated,
        ...(c.unknown ? { unknown: true } : {}),
        ...(c.key ? { key: c.key } : {}),
        threadId: "thr_a",
      });
  };
  for (let i = 0; i < 1000; i++) send("GET", "/v2/datasets/d/items", { data: { id: "rd", status: "SUCCEEDED" } });
  send("POST", "/v2/acts/u~a/runs", { data: { id: "ns1", status: "SUCCEEDED" } });
  send("GET", "/v2/actor-runs/run9", { data: { id: "run9", status: "SUCCEEDED", usageTotalUsd: 0.0123 } });
  send("GET", "/v2/actor-runs/run9", { data: { id: "run9", status: "SUCCEEDED", usageTotalUsd: 0.0131 } }); // grew after SUCCEEDED (L-5)
  return out;
}

test("the proxy's rows go through the real capability: reads leave none, an unknown row has no amount and is one per run, a run is one row and the first figure wins", async () => {
  forgetProjects();
  const base = harness({ principal: HOST }).ctx;
  const ctx: EngineCtx = {
    ...base,
    call: async (cap: string, input: unknown) =>
      cap === "threads.get" ? { thread: { scopeType: "project", scopeId: "prj_1" } } : base.call!(cap, input),
  };
  const rows = entries();
  assert.equal(rows.length, 3, "1,000 reads sent nothing; a spending call, and a run read twice");
  const results: unknown[] = [];
  for (const r of [...rows, ...rows]) results.push(await recordToolCost(ctx, r)); // a restart sends them again
  assert.deepEqual(
    results.map((x) => (x as { recorded: boolean }).recorded),
    [true, true, false, false, false, false],
  );
  const r = await byProject(ctx, { projectId: "prj_1" });
  assert.equal(r.totalMicros, 12_300, "the first figure of the run, and nothing for the unknown row");
  assert.deepEqual(r.unknownCount, [{ tool: "api.apify.com", count: 1 }]);
});
