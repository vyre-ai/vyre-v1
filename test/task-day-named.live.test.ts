// An agent names the day of a task for a colleague, on a real server: alone with its person the day is read on that persons clock, in a chat others share on the Spaces, as the agent is told to write times there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

let c: Company;
before(async () => {
  c = await company();
  await c.olivia("spaces.timezone.set", { timezone: "Asia/Bangkok" });
  await c.as("usr_olivia", "settings.set", { key: "profile.timezone", value: "Asia/Karachi" });
  await c.pump();
}, { timeout: 300_000 });
after(() => c?.stop());

async function dueIn(threadId: string, title: string): Promise<string> {
  const said = await c.turn(threadId, tool("tasks_create", { title, assigned: { kind: "person", id: "usr_noah" }, dueDay: "2030-01-09T09:00", ...key() }));
  const id = new RegExp(`"id":"(tsk_[a-z0-9]+)","kind":"work","title":"${title}`).exec(said)?.[1];
  assert.ok(id, said);
  const { task } = await c.as("usr_noah", "tasks.get", { taskId: id });
  assert.deepEqual(task.assigned, { kind: "person", id: "usr_noah" });
  return new Date(task.due).toISOString();
}

test("alone with its person, the day is on the person's clock", { timeout: 100_000 }, async () => {
  assert.equal(await dueIn(await c.chat(), "Order samples alone"), "2030-01-09T04:00:00.000Z");
});

test("in a chat with a colleague, the day is on the Space's clock", { timeout: 100_000 }, async () => {
  assert.equal(await dueIn(await c.room("usr_noah"), "Order samples together"), "2030-01-09T02:00:00.000Z");
});

test("in a channel, the day is on the Space's clock", { timeout: 100_000 }, async () => {
  assert.equal(await dueIn(await c.channel("Samples", ["usr_noah"]), "Order samples in a channel"), "2030-01-09T02:00:00.000Z");
});
