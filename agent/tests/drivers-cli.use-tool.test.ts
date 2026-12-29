// Vyre's use_tool carries the tool it runs in its input: both command-line engines report that tool.
import test from "node:test";
import assert from "node:assert/strict";
import { createClaudeDecoder } from "../src/drivers/cli/claude.ts";
import { createCodexDecoder } from "../src/drivers/cli/codex.ts";

test("claude: the call is told once, from the whole message, under the inner tool's name", () => {
  const d = createClaudeDecoder();
  const start = d.push(JSON.stringify({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", id: "t1", name: "mcp__vyre__use_tool" } } }));
  assert.deepEqual(start, []);
  const whole = d.push(JSON.stringify({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "mcp__vyre__use_tool", input: { name: "mail_message_get", arguments: { id: "x" } } }] } }));
  assert.deepEqual(whole, [{ type: "tool", phase: "call", id: "t1", name: "mcp__vyre__mail_message_get", wrapped: true }]);
  const done = d.push(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } }));
  assert.equal(done[0]?.type, "tool");
});

test("codex: the inner tool is named, with arguments as an object or as text", () => {
  for (const args of [{ name: "mail_message_get" }, JSON.stringify({ name: "mail_message_get" })]) {
    const d = createCodexDecoder();
    const out = d.push(JSON.stringify({ type: "item.started", item: { id: "i1", type: "mcp_tool_call", server: "vyre", tool: "use_tool", arguments: args } }));
    assert.deepEqual(out, [{ type: "tool", phase: "call", id: "i1", name: "vyre.mail_message_get", wrapped: true }]);
  }
  const d = createCodexDecoder();
  const out = d.push(JSON.stringify({ type: "item.started", item: { id: "i2", type: "mcp_tool_call", server: "vyre", tool: "use_tool", arguments: "{not json" } }));
  assert.deepEqual(out, [{ type: "tool", phase: "call", id: "i2", name: "vyre.use_tool" }]);
});
