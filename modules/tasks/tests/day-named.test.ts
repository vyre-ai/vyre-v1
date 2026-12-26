// An agent writes the day a text names ("by 30 December") as that day. The server turns it into the due time, on the clock of the person it works for: a model that has to sum it up itself gets it wrong or leaves it out.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, bot, newTask } from "../fixtures/seed.ts";

const agent = { id: bot.id, kind: "agent" as const, actingFor: alice.id };
const zone = (h: Harness, person: string, tz: string): void => void h.db.run("INSERT INTO tasks_tz (person, tz) VALUES (?, ?)", person, tz);
const dueOf = async (h: Harness, input: Record<string, unknown>, who: object = agent): Promise<string> =>
  new Date((await h.call("tasks.create", newTask(input), who as never)).task.due).toISOString();

test("a day is the end of that working day where the person the agent works for is", async () => {
  const h = harness();
  zone(h, alice.id, "Asia/Bangkok");
  zone(h, bob.id, "America/New_York");
  assert.equal(await dueOf(h, { dueDay: "2026-12-30" }), "2026-12-30T10:00:00.000Z");
  assert.equal(await dueOf(h, { dueDay: "2026-12-30", assigned: bob }), "2026-12-30T10:00:00.000Z", "the day was named by the one who asks, not by who gets the task");
  assert.equal(await dueOf(h, { dueDay: "2026-12-30" }, { id: bob.id }), "2026-12-30T22:00:00.000Z", "a person who names a day themselves: their own clock");
});

test("in a chat others share, and in a thread under it, the day is on the Space's clock; alone with the agent it is on the person's own", async () => {
  const h = harness();
  zone(h, alice.id, "Asia/Bangkok");
  const chats: Record<string, object> = {
    thr_alone: { kind: "chat", members: [alice, bot] },
    thr_group: { kind: "chat", members: [alice, bob, bot] },
    thr_channel: { kind: "channel", channelId: "chn_one", members: [alice] },
    thr_under: { kind: "thread", parentThreadId: "thr_channel", members: [alice] },
  };
  h.callee("threads.get", (i: { threadId: string }) => ({ thread: chats[i.threadId] }));
  h.callee("spaces.get", () => ({ space: { name: "Northwind", timezone: "America/New_York" } }));
  const at = (thread: string): Promise<string> => dueOf(h, { dueDay: "2026-12-30T09:00" }, { ...agent, thread });
  assert.equal(await at("thr_alone"), "2026-12-30T02:00:00.000Z");
  for (const t of ["thr_group", "thr_channel", "thr_under"]) assert.equal(await at(t), "2026-12-30T14:00:00.000Z", t);
});

test("a day with a time is that time", async () => {
  const h = harness();
  zone(h, alice.id, "Asia/Bangkok");
  assert.equal(await dueOf(h, { dueDay: "2026-12-30T09:30" }), "2026-12-30T02:30:00.000Z");
});

test("a person without a time zone, or with one nobody knows, gets the day in UTC", async () => {
  const h = harness();
  assert.equal(await dueOf(h, { dueDay: "2026-12-30" }), "2026-12-30T17:00:00.000Z");
  zone(h, alice.id, "Mars/Base");
  assert.equal(await dueOf(h, { dueDay: "2026-12-30" }), "2026-12-30T17:00:00.000Z");
});

test("a day that does not exist, or two times at once, makes no task and says why", async () => {
  const h = harness();
  for (const input of [{ dueDay: "2026-02-30" }, { dueDay: "2026-12-30T25:00" }, { dueDay: "2026-12-30", due: h.now() }, { dueDay: "2026-12-30", dueInMinutes: 5 }])
    await assert.rejects(h.call("tasks.create", newTask(input), agent), (e) => codeOf(e) === "validation.precondition_failed" && reasonOf(e) === "due_unclear", JSON.stringify(input));
  assert.equal(h.db.all("SELECT id FROM tasks_meta").length, 0);
});

test("a reminder can be set for a day and a time", async () => {
  const h = harness();
  const at = new Date(h.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  const { task } = await h.call("tasks.create", newTask({ dueDay: at, remind: true }), agent);
  assert.equal(task.due, Date.parse(`${at}:00Z`));
});
