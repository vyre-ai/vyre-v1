// An agent that is refused the same thing twice is told that another try will not change it.
import test from "node:test";
import assert from "node:assert/strict";
import { createMcpServer } from "../src/mcp/index.ts";
import type { McpCaller } from "../src/mcp/index.ts";
import { fakeInvoke, loadGenerated } from "../src/tools/harness.ts";
import { HostError, makeError } from "../../host/src/routes/errors.ts";
import { SAME_NO } from "../../lib/work-rule.ts";

const g = loadGenerated();

test("the second same refusal says so, the first does not, and a thing not found never does", async () => {
  let code: "permission.no_grant" | "permission.not_found" = "permission.no_grant";
  const fake = fakeInvoke(g.caps);
  const invoke: typeof fake.invoke = async (c, i, seed) => {
    if (c === "chat.people_status") throw new HostError(makeError(code, "a".repeat(32)));
    return fake.invoke(c, i, seed);
  };
  const caller: McpCaller = { kind: "driver", sessionId: "ses_a", space: "spc_1", principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_maya", threadId: "thr_chat", traceId: "a".repeat(32) };
  const server = createMcpServer({ catalog: g.catalog, defaults: g.defaults, invoke, open: async () => caller, now: () => 1_000_000 });
  const post = async (method: string, params: unknown) =>
    JSON.stringify(await server.handle({ method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  await post("tools/call", { name: "tool_search", arguments: { query: "people_status" } });
  const ask = () => post("tools/call", { name: "people_status", arguments: {} });
  const first = await ask();
  assert.ok(first.includes("permission.no_grant"), first.slice(0, 400));
  assert.ok(!first.includes(SAME_NO));
  assert.ok((await ask()).includes(SAME_NO));
  code = "permission.not_found";
  await ask();
  assert.ok(!(await ask()).includes(SAME_NO));
});
