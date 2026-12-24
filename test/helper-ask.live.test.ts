// Ask first, on a running Vyre: a person is asked once before an agent starts a helper, and after the yes the helper is there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

test("ask: one yes starts the helper, and nothing is asked a second time", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const lead = await newAgent(d, "Lead");
    const first = await chat(d, lead.id, "ask");
    const asked = await turn(d, first, lead.id, "crew_start", {
      threadId: first,
      title: "Order",
      brief: "Say hello.",
      idempotencyKey: "cs",
    });
    assert.equal((asked as Hold).capName, "engine.crew.start", JSON.stringify(asked));
    const jobs = async (): Promise<unknown[]> =>
      (await ok<{ jobs: unknown[] }>(d, "engine.crew.list", { threadId: first })).jobs;
    assert.equal((await jobs()).length, 0, "nothing starts before the yes");
    await ok(d, "tasks.act", { taskId: (asked as Hold).taskId, action: "approve" });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await jobs()).length === 1 ? true : null;
    });
    assert.deepEqual(await holds(d), [], "no second question");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
