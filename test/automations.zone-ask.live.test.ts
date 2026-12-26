// The whole way on a real server: an automation on UTC, the person's zone is saved for the first time, one question waits for them, and Move moves it.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";

test("saving a zone asks about an automation on UTC, and Move puts it on that clock", { timeout: 200_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
  let n = 0;
  type Reply = { channel: { mainThreadId: string }; automation: { id: string; status: string }; task: { actions: { label: string }[] } };
  const ok = async (cap: string, input: object): Promise<Reply> => {
    const r = await call(d, cap, { idempotencyKey: `z${++n}`, ...input });
    if (r.status === 200) return r.data as Reply;
    const again = await call(d, cap, input);
    assert.equal(again.status, 200, `${cap} ${JSON.stringify(again.data).slice(0, 300)}`);
    return again.data as Reply;
  };
  const until = async <T>(what: string, read: () => Promise<T | undefined>): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      await d.hooks?.pump?.();
      const v = await read();
      if (v !== undefined) return v;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error("never happened: " + what);
  };
  try {
    await connect(d);
    const channel = (await ok("channels.create", { name: "mornings", visibility: "public", memberIds: [], agentIds: [] })).channel;
    const automationId = (await ok("automations.create", {
      name: "Morning summary",
      definition: { triggers: [{ key: "schedule", config: { cron: "0 8 * * *", timezone: "UTC", missed: "skip" } }], nodes: [{ id: "p", key: "post_message", input: { threadId: channel.mainThreadId, text: "Good morning" } }] },
    })).automation.id;
    await ok("automations.set_enabled", { automationId, enabled: true });
    await ok("settings.set", { key: "profile.timezone", value: "Asia/Bangkok" });
    const question = await until("the question", async () =>
      ((await call(d, "tasks.needs_you", {})).data.items as { task: { id: string; title: string; actions: { label: string }[] } }[]).find((i) => i.task.title.includes("Morning summary"))?.task);
    assert.equal(question.title, '"Morning summary" runs at 08:00 UTC, that is 15:00 for you. Move it to 08:00 your time?');
    const task = (await ok("tasks.get", { taskId: question.id })).task;
    assert.deepEqual(task.actions.map((a: { label: string }) => a.label), ["Move", "Keep"]);
    const zone = async (): Promise<string> => (await call(d, "automations.get", { automationId })).data.automation.definition.triggers[0].config.timezone;
    assert.equal(await zone(), "UTC");
    await ok("tasks.act", { taskId: question.id, action: "approve" });
    await until("the move", async () => ((await zone()) === "Asia/Bangkok" ? true : undefined));
    assert.equal((await ok("automations.get", { automationId })).automation.status, "on");
  } finally {
    await d.stop();
  }
});
