// An agent in a chat set to Never ask puts a private task into a project only when its person named that task and that project there. Anything else is refused, and nobody is asked.
import test from "node:test";
import assert from "node:assert/strict";
import { clock } from "./memory-live-kit.ts";
import { settle, space, wentThrough } from "./support/private-task-kit.ts";

test("in Never ask the task goes only where its person asked for it; everything else is refused, and nobody is asked", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, diary, garden } = s;
  try {
    const mine = { kind: "agent", id: diary };
    const [a, b] = [await s.make("Fence", mine), await s.make("Gate", mine)];
    await settle(d);
    const never = (): Promise<string> => s.chat(diary, "never");
    const link = { taskId: b, recordId: garden };
    const read = await never();
    d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail:x', ?)", read, clock.t);
    for (const [why, chat, body, tool, input] of [
      ["nobody asked for it", await never(), "How is the gate?", "tasks_links_add", link],
      ["the same as an edit", await never(), "How is the gate now?", "tasks_update", { taskId: b, fields: { project: garden } }],
      ["another task than the one named", await never(), "Put the fence task in Garden, please", "tasks_links_add", link],
      ["outside words in the chat", read, "Put the gate task in the Garden project", "tasks_links_add", link],
    ] as const) {
      const got = await s.turn(chat, diary, body, tool, input);
      assert.ok("done" in got, `${why}: it waits for a person`);
      assert.equal(got.done.ok, false, `${why}: it went through`);
      assert.match(JSON.stringify(got.done.content), /never_ask/, why);
      assert.equal(s.filed(b), null, why);
    }
    wentThrough(await s.turn(await never(), diary, "Put the fence task in the Garden project", "tasks_links_add", { taskId: a, recordId: garden }), "named");
    assert.equal(s.filed(a), garden);
    assert.deepEqual(await s.holds(), []);
  } finally {
    await d.stop();
  }
});
