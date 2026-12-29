// When a turn began to wait is written down, so the wait is never counted as work, also after the answer ended the turn hours later.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider, toolRunnerFrom } from "../src/turn-engine/index.ts";

test("a turn that waits keeps the moment it stopped working, before and after the answer", async () => {
  let at = 1_000;
  const p = scriptedProvider({ script: [{ type: "tool_call", id: "c", name: "browser_ask_signin", input: { why: "Sign in to Harbor" } }, { type: "done" }] });
  const kept: Array<number | undefined> = [];
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    now: () => at,
    callTool: toolRunnerFrom(async () => {
      at = 9_000;
      return { kind: "result", result: { ok: true, content: {} }, parkOn: { blockId: "blk_1" } };
    }),
    onTurnEnd: (turn) => void kept.push(turn.info?.parkedAt),
  });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
  engine.receive({ threadId: "T", author: { kind: "person", id: "dana" }, body: "go" });
  await engine.idle("T");
  assert.deepEqual(kept, [9_000]);
  at = 14_400_000;
  engine.release("blk_1");
  const turn = engine.turns("T")[0];
  assert.equal(turn?.endedAt, 14_400_000);
  assert.equal(turn?.info?.parkedAt, 9_000);
});
