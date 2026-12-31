// Ticket 24: an agent that searches for something it has no tool for is told why and what stands in its way, on the same answer as the tools found. An ordinary request is answered as before.
import test from "node:test";
import assert from "node:assert/strict";
import { ctx, makeSession } from "../src/tools/harness.ts";

interface Answer {
  tools: Array<{ name: string }>;
  noTool?: Array<{ action: string; why: string }>;
  noToolHint?: string;
}

const search = async (query: string): Promise<Answer> => {
  const { session } = makeSession();
  const out = await session.call({ ...ctx(), turnId: `turn-${query}` }, "tool_search", { query });
  assert.equal(out.kind, "result");
  assert.ok(out.kind === "result" && out.result.ok);
  return (out.result.content as { data: Answer }).data;
};

test("asking for something only a person presses says so and why", async () => {
  const a = await search("make this agent my chief of staff");
  assert.equal(a.noTool?.[0]?.action, "agents.set_chief");
  assert.match(a.noTool?.[0]?.why ?? "", /only they choose/);
  assert.match(a.noToolHint ?? "", /do not look for a way round/i);
});

test("asking for something reached through another tool names that tool", async () => {
  const a = await search("change the SMTP server for outgoing mail");
  assert.match(a.noTool?.[0]?.why ?? "", /mail_configure/);
});

test("an ordinary request is answered as before", async () => {
  for (const q of ["create a task", "find a file", "send an email to Bob", "post in the forum"]) {
    const a = await search(q);
    assert.equal(a.noTool, undefined, `${q}: ${JSON.stringify(a.noTool)}`);
    assert.ok(a.tools.length > 0, q);
  }
});
