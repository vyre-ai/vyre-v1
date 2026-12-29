// An engine that runs its own tools (Claude Code) can not be parked by Vyre: what it gets back from the call is all that tells it to stop. A question or a sign-in says so; any other call does not.
import test from "node:test";
import assert from "node:assert/strict";
import { createMcpServer } from "../src/mcp/index.ts";
import type { McpCaller } from "../src/mcp/index.ts";
import { fakeInvoke, loadGenerated } from "../src/tools/harness.ts";
import { WAITS_FOR_ANSWER } from "../../lib/asked-elsewhere.ts";

const g = loadGenerated();
const NAMES: Record<string, string> = {
  "chat.question.ask": "ask_question",
  "terminal.ask_signin": "terminal_ask_signin",
  "computers.browser.ask_signin": "browser_ask_signin",
  "chat.people_status": "people_status",
};
const ASKS: Array<[string, Record<string, unknown>]> = [
  ["chat.question.ask", { threadId: "thr_chat", prompt: "Which one?", mode: "free" }],
  ["terminal.ask_signin", { threadId: "thr_chat", terminalId: "trm_1", why: "GitHub" }],
  ["computers.browser.ask_signin", { threadId: "thr_chat", why: "GitHub" }],
];

async function told(cap: string, input: Record<string, unknown>, output: unknown): Promise<string> {
  const name = NAMES[cap];
  assert.equal(g.catalog.byName(name ?? "")?.cap, cap);
  const fake = fakeInvoke(g.caps);
  const invoke: typeof fake.invoke = async (c, i, seed) => {
    const out = await fake.invoke(c, i, seed);
    return c === cap && out.status === "ok" ? { ...out, output } : out;
  };
  const caller: McpCaller = {
    kind: "driver",
    sessionId: "ses_a",
    space: "spc_1",
    principal: { kind: "agent", id: "agt_intake" },
    actingFor: "usr_maya",
    threadId: "thr_chat",
    traceId: "a".repeat(32),
  };
  const server = createMcpServer({ catalog: g.catalog, defaults: g.defaults, invoke, open: async () => caller, now: () => 1_000_000 });
  const post = (method: string, params: unknown) =>
    server.handle({ method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  // a tool that is not listed is looked up first, as an agent does
  await post("tools/call", { name: "tool_search", arguments: { query: name } });
  const res = JSON.stringify(await post("tools/call", { name, arguments: input }));
  assert.ok(fake.calls.some((c) => c.cap === cap), `${cap} ran: ${res.slice(0, 400)}`);
  return res;
}

for (const [cap, input] of ASKS)
  test(`${cap}: the agent is told to end its turn and wait for the answer`, async () => {
    assert.ok((await told(cap, input, { blockId: "blk_1", messageId: "msg_1" })).includes(WAITS_FOR_ANSWER));
  });

test("nobody was asked, or the call asks nobody: the agent is not told to stop", async () => {
  assert.ok(!(await told("chat.question.ask", ASKS[0]![1], { messageId: "msg_1", notAsked: "Go on." })).includes(WAITS_FOR_ANSWER));
  assert.ok(!(await told("chat.people_status", {}, { people: [] })).includes(WAITS_FOR_ANSWER));
});
