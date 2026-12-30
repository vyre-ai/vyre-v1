// The first real act for words typed on Home waits for the job's own thread, whichever way the agent acts: a tool of Vyre's, or one its command-line engine brings. Reading never waits.
import test from "node:test";
import assert from "node:assert/strict";
import { bindBeforeAct, heldAct, isAct } from "../src/tools/home-gate.ts";
import { TOKEN, driverCaller, startMcp } from "../fixtures/golden-streams/rig.ts";

const HELD = "This job has its own thread now.";

test("an engine's own tool waits when it acts, and does not when it only looks", async () => {
  let asked = 0;
  const rig = await startMcp({ [TOKEN]: driverCaller() });
  const hook = async (tool_name: string): Promise<string | null> => {
    const r = await fetch(rig.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "vyre/hook", params: { event: "PreToolUse", payload: { tool_name, tool_input: { command: "ls" } } } }),
    });
    return ((await r.json()) as { result: { block: string | null } }).result.block;
  };
  try {
    bindBeforeAct(async () => (asked++, HELD));
    for (const t of ["Read", "Grep", "WebSearch", "TodoWrite", "mcp__vyre__message_person"]) assert.equal(await hook(t), null, t);
    assert.equal(asked, 0);
    for (const t of ["Bash", "Write", "Edit", "Agent", "a_tool_of_tomorrow"]) assert.equal(await hook(t), HELD, t);
    bindBeforeAct(async () => null);
    assert.equal(await hook("Bash"), null);
  } finally {
    bindBeforeAct(null);
    await rig.close();
  }
});

test("a question that fails holds the act", async () => {
  try {
    bindBeforeAct(async () => {
      throw new Error("down");
    });
    assert.match((await heldAct("T", "juno")) ?? "", /^Not done/);
  } finally {
    bindBeforeAct(null);
  }
});

test("what an agent reads or keeps for itself is no act", () => {
  assert.equal(isAct({ effects: "read", cap: "tasks.list" }), false);
  assert.equal(isAct({ effects: "write", cap: "memory.page.put" }), false);
  assert.equal(isAct({ effects: "write", cap: "tasks.create" }), true);
});
