// A running server takes off what an action does not declare: starting a chat has no project, so naming one beside it puts the chat nowhere. The action that does declare it still gets it.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, makeAgent, ok, seededDir, stop } from "./support/eco-live.ts";

process.env["VYRE_TEST_UNDECLARED"] = "allow";

test("a detail the action does not declare never reaches it", async () => {
  const d = await boot(seededDir(), (async () => Promise.reject(new Error("no model here"))) as never);
  try {
    await connect(d);
    const agent = await makeAgent(d, "Intake");
    const projectId = (await ok(d, "projects.create", { type: "project", title: "Roof", idempotencyKey: "roof" })).projectId as string;
    const start = async (cap: string): Promise<string> =>
      JSON.stringify(await ok(d, "threads.get", { threadId: (await ok(d, cap, { kind: "chat", agentIds: [agent], projectId, idempotencyKey: cap })).thread.threadId }));
    assert.doesNotMatch(await start("chat.start"), new RegExp(projectId));
    assert.match(await start("threads.start"), new RegExp(projectId));
  } finally {
    await stop(d);
  }
});
