// A call that names an agent by something that cannot be an agent's id never leaves the app (Larkin, 30 Nov 2026: three bad_input answers a screen for a member whose Assistant was never made).
import test from "node:test";
import assert from "node:assert/strict";
import { CapError, createCapCaller, malformedAgentId } from "./index.ts";

const routes = async () => [
  { method: "POST", path: "/v1/agents/get", cap: "agents.get", v: 1 },
  { method: "POST", path: "/v1/agents/summary", cap: "agents.summary", v: 1 },
  { method: "POST", path: "/v1/terminal/workspace", cap: "terminal.workspace", v: 1 },
  { method: "POST", path: "/v1/records/get", cap: "records.get", v: 1 },
];

test("an empty, placeholder or non-string agent id is not asked, as the answer a missing agent gets", async () => {
  let sent = 0;
  const call = createCapCaller({
    baseUrl: "https://a.example",
    token: () => "t",
    routes,
    fetch: (async () => {
      sent++;
      return new Response(JSON.stringify({ data: { agent: {} } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch,
  });
  for (const [cap, id] of [
    ["agents.get", ""],
    ["agents.summary", "undefined"],
    ["terminal.workspace", "Test"],
    ["agents.get", null],
    ["agents.get", 42],
    ["agents.get", "agt_"],
    ["agents.get", "agt_ABC"],
  ] as const)
    await assert.rejects(
      call(cap, { agentId: id }),
      (e: unknown) => e instanceof CapError && e.code === "validation.not_found" && e.status === 404,
      `${cap} ${JSON.stringify(id)}`,
    );
  assert.equal(sent, 0, "nothing went out");
  await call("agents.get", { agentId: "agt_01a22e8c3fd3434a9318383c5d5c3782" });
  assert.equal(sent, 1, "a real id still goes");
});

test("only the capabilities that take an agent's id are checked, and a missing agentId is the Space's to refuse", () => {
  assert.equal(malformedAgentId("records.get", { agentId: "" }), false);
  assert.equal(malformedAgentId("agents.list", {}), false);
  assert.equal(malformedAgentId("agents.get", {}), false);
  assert.equal(malformedAgentId("agents.get", { agentId: "agt_abc123" }), false);
  assert.equal(malformedAgentId("computers.browser.stream", { agentId: "" }), true);
});

test("an agent the Space says is not there is not asked about again for a while, and a new agent clears it", async () => {
  let sent = 0;
  let exists = false;
  const call = createCapCaller({
    baseUrl: "https://a.example",
    token: () => "t",
    routes: async () => [
      { method: "POST", path: "/v1/agents/get", cap: "agents.get", v: 1 },
      { method: "POST", path: "/v1/agents/create", cap: "agents.create", v: 1, idempotency: "none" },
    ],
    fetch: (async (url: string) => {
      sent++;
      if (String(url).endsWith("/agents/create"))
        return new Response(JSON.stringify({ data: { agent: { agentId: "agt_new1" } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      return exists
        ? new Response(JSON.stringify({ data: { agent: {} } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : new Response(
            JSON.stringify({ error: { code: "validation.not_found", message: "That agent does not exist." } }),
            { status: 404, headers: { "content-type": "application/json" } },
          );
    }) as unknown as typeof fetch,
  });
  const ask = (id: string) => call("agents.get", { agentId: id });
  await assert.rejects(ask("agt_stale1"), (e: unknown) => e instanceof CapError && e.code === "validation.not_found");
  await assert.rejects(ask("agt_stale1"), (e: unknown) => e instanceof CapError && e.code === "validation.not_found");
  await assert.rejects(ask("agt_stale1"));
  assert.equal(sent, 1, "asked once, answered from the first answer after");
  await assert.rejects(ask("agt_other1"));
  assert.equal(sent, 2, "another id is asked");
  exists = true;
  await assert.rejects(ask("agt_stale1"), "still remembered");
  await call("agents.create", { name: "x", idempotencyKey: "k" });
  assert.ok(await ask("agt_stale1"), "a new agent clears what was remembered");
});
