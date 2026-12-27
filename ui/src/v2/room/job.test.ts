// A job made in a chat is a card with Turn on, not a grey line: a new job is off until a person turns it on.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { maps, msgOf } from "../phone/live.ts";
import { createLiveProvider } from "../provider/index.ts";
import { pressJob, type JobMessage } from "./job.ts";
import { messagesOf } from "./live.ts";
import { withJobs } from "./job-live.ts";
import { boot, settle, acts } from "./test-boot.ts";
import { createSampleData } from "./sample.ts";
import { textOf } from "./vnode.ts";
import { listView } from "./view.ts";

type Row = Parameters<typeof messagesOf>[0];
const card = { type: "link_card", id: "b1", data: { icon: "flow", lead: "Flow drafted", title: "Morning price check", body: "Every day at 8", target: { type: "automation", id: "aut_1" } } };
const row = { messageId: "m1", kind: "system", body: "Flow drafted: Morning price check", author: { id: "system", kind: "system" }, blocks: [card], createdAt: 1, threadSeq: 2 } as unknown as Row;
const jobs = (status: string) => withJobs((async () => ({ automation: { name: "Morning price check", status } })) as never, messagesOf(row));

test("the card of a job is read as a job, once, with what it does", () => {
  const got = messagesOf(row);
  assert.deepEqual(got.map((m) => m.k), ["job"]);
  assert.equal(msgOf(got[0]!).k, "job");
});

test("a job that is off says so and offers Turn on; pressing it turns it on", async () => {
  const sent: unknown[] = [];
  const sample = createSampleData();
  const data = { ...sample.data, act: async (name: string, input?: unknown) => (name === "room.job.on" ? void sent.push(input) : sample.data.act(name, input)) };
  const { room } = await boot({ data: data as never });
  room.state.view = { ...room.state.view!, messages: await jobs("draft"), since: undefined } as never;
  assert.match(textOf(listView(room.state)), /Morning price check.*Every day at 8.*Nothing runs until you turn it on.*Turn on.*Test.*Open/s);
  await room.act("job-on", { id: "m1" });
  await settle();
  assert.deepEqual(sent, [{ job: "aut_1" }]);
  assert.match(textOf(listView(room.state)), /On\./);
  assert.equal(acts(room, "job-on").length, 0);
});

test("a job that is on offers no Turn on, and one that cannot be read claims nothing", async () => {
  const { room } = await boot();
  room.state.view = { ...room.state.view!, messages: await jobs("on"), since: undefined } as never;
  assert.match(textOf(listView(room.state)), /On\./);
  assert.equal(acts(room, "job-on").length, 0);
  const unread = await withJobs((async () => { throw new Error("no"); }) as never, messagesOf(row));
  room.state.view = { ...room.state.view!, messages: unread, since: undefined } as never;
  assert.doesNotMatch(textOf(listView(room.state)), /turn it on|On\./);
  assert.equal(acts(room, "job-open").length, 1);
});

test("on a phone, Turn on and Test reach the job", async () => {
  const calls: unknown[] = [];
  const data = createLiveProvider({ call: async (cap: string, input: unknown) => (calls.push([cap, input]), {}) }, maps, createTestClock());
  await data.act("room.job.on", { job: "aut_1" });
  await data.act("room.job.test", { job: "aut_1" });
  assert.deepEqual(calls, [["automations.set_enabled", { automationId: "aut_1", enabled: true }], ["automations.test", { automationId: "aut_1" }]]);
});

test("Open, and Test, show the job on the page the app has for it", async () => {
  const opened: unknown[] = [];
  const ctx = { data: { act: async () => ({ ok: true }) }, onOpen: (t: unknown) => opened.push(t) } as never;
  const job = messagesOf(row)[0] as JobMessage;
  await pressJob(ctx, job, "job-open");
  await pressJob(ctx, job, "job-test");
  const page = { kind: "loop", id: "aut_1", title: "Morning price check" };
  assert.deepEqual(opened, [page, page]);
});

test("once it is on, the card no longer says it goes out when you turn it on", async () => {
  const { room } = await boot();
  const messages = (await jobs("on")).map((m) => (m.k === "job" ? { ...m, body: "Every day at 8 am\nThen email the summary, goes out once you turn this on" } : m));
  room.state.view = { ...room.state.view!, messages, since: undefined } as never;
  assert.match(textOf(listView(room.state)), /Then email the summary/);
  assert.doesNotMatch(textOf(listView(room.state)), /once you turn this on/);
});
