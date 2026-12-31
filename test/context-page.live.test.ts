// The Context page over a booted daemon with only the model scripted: the numbers on it are the ones the server measured, part by part.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { screen } from "./support/room-screen.ts";

test("after two replies the Context page draws the parts of the chat with the server's own numbers", async () => {
  let turn = 0;
  const model = scriptedModel(async function* (_input, run) {
    turn += 1;
    yield* run("records_query", { type: "contact" });
    yield { type: "text", text: `Reply ${turn}.` };
    yield { type: "usage", inputTokens: 20_000 * turn, outputTokens: 100, contextTokens: 30_000 * turn, contextWindow: 200_000, model: "claude-sonnet-4-5" };
    yield { type: "done" };
  });
  const dir = seededDir();
  const d = await boot(dir, model);
  try {
    await connect(d);
    const agent = await makeAgent(d, "Worker");
    const chat = await startChat(d, agent, "cx");
    await ok(d, "threads.set_mode", { threadId: chat, mode: "auto", idempotencyKey: "cx-mode" });
    const say = async (n: number): Promise<void> => {
      await ok(d, "chat.post", { threadId: chat, body: `Question ${n}: who are our contacts?`, mentions: [{ kind: "agent", id: agent }], idempotencyKey: `cx-${n}` });
      await waitFor(async () => (JSON.stringify(await ok(d, "chat.messages.list", { threadId: chat })).includes(`Reply ${n}.`) ? true : null), 20_000, () => "NO REPLY " + n + " turns " + turn);
    };
    await say(1);
    await say(2);
    type Map_ = { messages: number[]; parts: Array<{ name: string; series: number[] }> };
    const map = (await waitFor(async () => {
      const f = ((await ok(d, "engine.work.view", { threadId: chat })) as { numbers?: { agents: Array<{ contextMap?: Map_ }> } }).numbers;
      const m = f?.agents[0]?.contextMap;
      return m && m.messages.length > 1 ? m : null;
    }, 20_000)) as Map_;

    const s = await screen(d, d.token, "usr_olivia", chat, [{ id: agent, name: "Worker" }]);
    await s.room.act("work-side", {});
    await s.room.act("instrument", { id: "context" });
    const page = await waitFor(async () => (/works from/.test(s.text()) ? s.text() : null), 15_000, () => s.text());
    for (const p of map.parts) assert.ok(page.includes(p.name), `${p.name} is on the page`);
    assert.match(page, /60k/);
    s.room.destroy();
  } finally {
    await stop(d);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
