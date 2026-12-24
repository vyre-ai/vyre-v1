// The same start asked twice answers with the chat it made, but only while the one who asks may still read it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { start } from "../handlers/thread.ts";
import { post } from "../handlers/post.ts";
const world = () => harness({ calls: { "settings.get": () => ({ row: { value: 20 } }), "access.agents_can_call.get": () => ({ on: true }) } });
test("a repeated start by someone who was removed since shows them nothing of the chat", async () => {
  const hn = world();
  const input = { kind: "chat" as const, agentIds: ["agt_intake"], first: "Hello", idempotencyKey: "k1" };
  const a = await start(hn.ctx, input);
  const id = String(a.thread["threadId"]);
  hn.raw.run("UPDATE chat_thread SET starter = ? , title = ? WHERE id = ?", "usr_maya", "Renamed after removal", id);
  hn.raw.run("UPDATE chat_thread_member SET deleted_at = 1 WHERE thread = ?", id);
  await assert.rejects(async () => post(hn.ctx, { threadId: id, body: "x" }), "control: no longer in the chat");
  const again = await start(hn.ctx, input).then((r) => JSON.stringify(r), (e) => `refused ${JSON.stringify(e.error ?? String(e))}`);
  assert.match(again, /^refused/, again);
});
