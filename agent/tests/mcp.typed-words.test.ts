// A command-line engine (Claude Code, Codex) calls Vyre's tools over MCP. A word the person typed themselves ("make a test post") may be used there as it may on an API engine; a placeholder nobody asked for is still refused.
import test from "node:test";
import assert from "node:assert/strict";
import { TOKEN, driverCaller, startMcp } from "../fixtures/golden-streams/rig.ts";
import { clearTurnCause, noteTurnStart } from "../src/tools/turn-start.ts";
import type { McpCaller } from "../src/mcp/index.ts";

/** Makes a task called "test"; true when the call reached Vyre. */
async function makesTest(caller: McpCaller): Promise<boolean> {
  const rig = await startMcp({ [TOKEN]: caller });
  try {
    const post = async (method: string, params: unknown, session?: string): Promise<Response> =>
      fetch(rig.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${TOKEN}`,
          ...(session ? { "mcp-session-id": session } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
    const hello = await post("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    });
    await hello.text();
    const out = await post(
      "tools/call",
      { name: "tasks_create", arguments: { title: "test" } },
      hello.headers.get("mcp-session-id") ?? undefined,
    );
    const text = await out.text();
    if (/Don't call tools to test them/.test(text)) return false;
    assert.ok(rig.invokes.some((c) => c.cap === "tasks.create"), text);
    return true;
  } finally {
    await rig.close();
  }
}

const note = (asker: string, words: string): void =>
  noteTurnStart("thr_1", "agt_intake", 1, "message", undefined, { asker, words });

test("the asker typed the word: the call runs", async () => {
  note("per_dana", "yes\nMake a test task");
  assert.equal(await makesTest(driverCaller()), true);
});

test("nobody typed it, somebody else typed it, or the turn is over: the call is refused", async () => {
  note("per_dana", "Make a task for the Rivera file");
  assert.equal(await makesTest(driverCaller()), false);
  note("per_leo", "Make a test task");
  assert.equal(await makesTest(driverCaller()), false);
  note("per_dana", "Make a test task");
  clearTurnCause("thr_1", "agt_intake");
  assert.equal(await makesTest(driverCaller()), false);
});

test("an agent from outside never borrows the words of a turn", async () => {
  note("per_dana", "Make a test task");
  assert.equal(await makesTest(driverCaller({ kind: "outside" })), false);
});
