// Work given out as a task, on a running Vyre: the agent that does it is as free as the chat it came from, no freer and no less.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

test("a task made in a Never ask chat works on without a question, one made in an Ask first chat asks", async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const lead = await newAgent(d, "Lead");
    type Made = { task: { id: string; title: string; threadId?: string } };
    // a task that waited for a yes is made a moment after it
    const chatOfTask = (title: string): Promise<string> =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        const t = (await ok<{ tasks: Made["task"][] }>(d, "tasks.list", { scope: "all" })).tasks.find((x) => x.title === title);
        return t ? ((await ok<Made>(d, "tasks.get", { taskId: t.id })).task.threadId ?? null) : null;
      });
    const make = (title: string) => ({ title, assigned: { kind: "agent", id: lead.id }, idempotencyKey: title });
    const level = async (id: string): Promise<string> =>
      (await ok<{ thread: { mode: string } }>(d, "threads.get", { threadId: id })).thread.mode;

    const free = await chat(d, lead.id, "never");
    const said = await turn(d, free, lead.id, "tasks_create", make("Free work"));
    assert.equal(typeof said, "string", JSON.stringify(said));
    const freeTask = await chatOfTask("Free work");
    assert.notEqual(freeTask, free);
    assert.equal(await level(freeTask), "never");
    // the door agrees with what the screen says: what Auto holds is refused here and waits for nobody
    const refused = await turn(d, freeTask, lead.id, "threads_set_mode", { threadId: freeTask, mode: "auto" });
    assert.match(String(refused), /never_ask/);
    assert.deepEqual(await holds(d), []);
    await ok(d, "threads.set_mode", { threadId: free, mode: "auto" });
    const now = await turn(d, freeTask, lead.id, "threads_set_mode", { threadId: freeTask, mode: "auto" });
    assert.equal((now as Hold).capName, "threads.set_mode", "the chat it came from went to Auto, so it asks again");

    // what the person presses in the task's own chat counts there, also at the door
    await ok(d, "threads.set_mode", { threadId: freeTask, mode: "never" });
    assert.equal(await level(freeTask), "never");
    assert.match(String(await turn(d, freeTask, lead.id, "threads_set_mode", { threadId: freeTask, mode: "auto" })), /never_ask/);

    const careful = await chat(d, lead.id, "ask");
    const asked = await turn(d, careful, lead.id, "tasks_create", make("Careful work"));
    if (typeof asked !== "string") await ok(d, "tasks.act", { taskId: asked.taskId, action: "approve" });
    assert.equal(await level(await chatOfTask("Careful work")), "ask");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
