// The agent may say which choice it would take. Only a real choice of a pick-one question is kept: nothing is marked for the person otherwise.
import test from "node:test";
import assert from "node:assert/strict";
import { INTAKE, harness } from "../fixtures/harness.ts";
import { questionAsk } from "../handlers/g24d.ts";
import { start } from "../handlers/thread.ts";

const options = [{ key: "a", label: "Monday" }, { key: "b", label: "Friday" }];

test("a suggested choice reaches the card only when it names one of the choices of a pick-one question", async () => {
  const hn = harness({ calls: { "tasks.create": () => ({ task: { id: "tsk_q1" } }), "chat.post": () => ({}) } });
  const threadId = (await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"] as string;
  const ask = async (mode: "single" | "multi", suggested?: string) => {
    await questionAsk(hn.agent(), { threadId, prompt: "Which day shall I send it?", mode, options, ...(suggested ? { suggested } : {}) });
    const row = hn.rows("SELECT data FROM chat_block ORDER BY rowid DESC LIMIT 1")[0] as { data: string };
    return (JSON.parse(row.data) as { suggested?: string }).suggested;
  };
  assert.equal(await ask("single", "b"), "b");
  assert.equal(await ask("single", "z"), undefined);
  assert.equal(await ask("single"), undefined);
  assert.equal(await ask("multi", "b"), undefined);
});
