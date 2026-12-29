// What the clock does with the rules: reads as the writer, tells once, and never lets one rule stop another.
import test from "node:test";
import assert from "node:assert/strict";
import { periodStart } from "../handlers/watch.ts";
import { setWatchdogHost } from "../host.ts";
import { ADMIN, ALINA, CALLS, CHAT, harness, HOUR, ME, NOW } from "../fixtures/harness.ts";

const here = { projectId: CALLS };
const DAY = "Tell me if spending passes $300 in a day";
const usd = (n: number): number => n * 1_000_000;
const add = async (w: ReturnType<typeof harness>, text: string, where: object = here, who = ME): Promise<string> =>
  (await w.call("watchdog.rules.add", { text, ...where }, who)).rule.ruleId;
const states = async (w: ReturnType<typeof harness>, who = ME): Promise<string[]> =>
  (await w.call("watchdog.rules.list", here, who)).rules.map((r: { state: string }) => r.state);

test("the writer is told once when spending passes the amount, and again the next day", async () => {
  const w = harness();
  await add(w, DAY);
  w.world.spent.push({ at: NOW - HOUR, micros: usd(300) });
  await w.look();
  assert.equal(w.world.notices.length, 0, "exactly the amount has not passed it");
  assert.deepEqual(await states(w), ["ok"]);
  w.world.spent.push({ at: NOW, micros: usd(12.5) });
  await w.look();
  await w.look();
  assert.equal(w.world.notices.length, 1);
  const n = w.world.notices[0]!;
  assert.equal(n.to, ME);
  assert.equal(n.kind, "rule.broken");
  assert.equal(n.data.title, "$312.50 spent this day");
  assert.equal(n.body, `Your rule: ${DAY}`);
  assert.deepEqual(n.subject, { type: "project", id: CALLS });
  assert.deepEqual(await states(w), ["broken"]);
  w.world.now += 24 * HOUR;
  await w.look();
  assert.deepEqual(await states(w), ["ok"], "a new day starts at nothing");
  w.world.spent.push({ at: w.world.now, micros: usd(301) });
  await w.look();
  assert.equal(w.world.notices.length, 2);
});

test("a day, a week and a month begin on the Space's clock", () => {
  const zone = "Asia/Bangkok"; // seven hours ahead
  assert.equal(periodStart(NOW, "day", zone), Date.UTC(2026, 11, 15, 17));
  assert.equal(periodStart(NOW, "week", zone), Date.UTC(2026, 11, 13, 17), "Monday");
  assert.equal(periodStart(NOW, "month", zone), Date.UTC(2026, 10, 30, 17));
  assert.equal(periodStart(Date.UTC(2026, 11, 20, 12), "week", "UTC"), Date.UTC(2026, 11, 14), "a Sunday belongs to the week before");
});

test("late tasks are told once until they are fixed, then again", async () => {
  const w = harness();
  await add(w, "Tell me when a task is late");
  for (const [late, told] of [[0, 0], [1, 1], [3, 1], [0, 1], [2, 2]] as const) {
    w.world.lateTasks = late;
    await w.look();
    assert.equal(w.world.notices.length, told, `${late} late`);
  }
  assert.equal(w.world.notices[1]!.data.title, "2 tasks are late");
});

test("every read is the writer's own, and a writer who lost access learns nothing more", async () => {
  const w = harness();
  await add(w, DAY);
  await w.look();
  assert.ok(w.world.reads.length > 0 && w.world.reads.every((r) => r.person === ME));
  w.world.editors = [ADMIN];
  w.world.spent.push({ at: NOW, micros: usd(900) });
  await w.look();
  assert.equal(w.world.notices.length, 0);
  assert.deepEqual(await states(w, ADMIN), ["unreadable"], "it does not say that all is well");
});

test("a chat's rule counts only that chat, and ends when its writer leaves the chat", async () => {
  const w = harness();
  await add(w, DAY, { threadId: CHAT });
  w.world.spent.push({ at: NOW, micros: usd(900) }, { at: NOW, micros: usd(10), thread: CHAT });
  await w.look();
  assert.equal(w.world.notices.length, 0);
  w.world.inChat = [ALINA];
  w.world.spent.push({ at: NOW, micros: usd(500), thread: CHAT });
  await w.look();
  assert.equal(w.world.notices.length, 0, "no longer in the chat");
  w.world.inChat = [ME];
  await w.look();
  assert.equal(w.world.notices[0]?.data.title, "$510 spent this day");
});

test("a chat whose own spending is not known is not called fine", async () => {
  const w = harness();
  await add(w, DAY, { threadId: CHAT });
  w.world.others = usd(5);
  await w.look();
  assert.equal((await w.call("watchdog.rules.list", { threadId: CHAT })).rules[0].state, "unreadable");
});

test("a chat's money is its project's also when the chat only names it, and a chat that is counted somewhere else is not called fine", async () => {
  for (const [scope, state] of [[{}, "ok"], [{ scopeType: "task", scopeId: "tsk_1" }, "ok"], [{ scopeType: "task", scopeId: "tsk_other" }, "unreadable"], [{ scopeType: "project", scopeId: "prj_other" }, "unreadable"], [{ scopeType: "goal", scopeId: "gol_1" }, "unreadable"]] as const) {
    const w = harness();
    await add(w, DAY, { threadId: CHAT });
    w.world.chatScope = scope;
    await w.look();
    w.world.chatScope = { scopeType: "project", scopeId: CALLS };
    assert.equal((await w.call("watchdog.rules.list", { threadId: CHAT })).rules[0].state, state, JSON.stringify(scope));
  }
});

test("a price that is not known is never called fine, and what is known still warns", async () => {
  const w = harness();
  await add(w, DAY);
  await add(w, DAY, {}, ADMIN);
  w.world.unknown = [{ tool: "apify", count: 1 }];
  await w.look();
  assert.deepEqual(await states(w, ADMIN), ["unreadable", "unreadable"]);
  assert.equal(w.world.notices.length, 0);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  await w.look();
  assert.deepEqual(await states(w, ADMIN), ["broken", "broken"]);
  assert.equal(w.world.notices.length, 2);
});

test("the Space's rule is not called fine when some of the money is not in the total", async () => {
  const w = harness();
  await add(w, DAY, {}, ADMIN);
  w.world.whole = false;
  await w.look();
  assert.equal((await w.call("watchdog.rules.list", {}, ADMIN)).rules[0].state, "unreadable");
});

test("money spent just before midnight is told after it, once", async () => {
  const w = harness();
  await add(w, DAY);
  const midnight = Date.UTC(2026, 11, 16, 17); // in Phuket
  w.world.now = midnight - HOUR;
  await w.look();
  w.world.spent.push({ at: midnight - 1, micros: usd(900) });
  w.world.now = midnight + 60_000;
  w.world.noticesFail = true;
  await w.look();
  w.world.noticesFail = false;
  await w.look();
  await w.look();
  assert.deepEqual(w.world.notices.map((n) => n.data.title), ["$900 spent on 16 Dec"]);
  assert.deepEqual(await states(w), ["ok"], "the new day has spent nothing");
});

test("after days without a look every day is still read", async () => {
  const w = harness();
  await add(w, DAY); // and never looked at on its first day
  for (const day of [0, 2, 3]) w.world.spent.push({ at: NOW + day * 24 * HOUR, micros: usd(400 + day) });
  w.world.now = NOW + 3 * 24 * HOUR;
  await w.look();
  await w.look();
  assert.deepEqual(w.world.notices.map((n) => n.data.title), ["$400 spent on 16 Dec", "$402 spent on 18 Dec", "$403 spent this day"]);
});

test("one rule that cannot be read does not stop the next", async () => {
  const w = harness();
  await add(w, DAY, {}, ADMIN);
  w.world.now++; // they are read oldest first
  await add(w, DAY, here, ADMIN);
  w.world.now++;
  await add(w, DAY);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  w.world.editors = [ME]; // the middle rule's writer may no longer open the project
  await w.look();
  assert.deepEqual(w.world.notices.map((n) => n.to), [ADMIN, ME], "the Space's rule and the last one; the middle one was refused");
});

test("a notice that did not go out is tried again", async () => {
  const w = harness();
  await add(w, DAY);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  w.world.noticesFail = true;
  await w.look();
  w.world.noticesFail = false;
  await w.look();
  assert.equal(w.world.notices.length, 1);
});

test("without a way to read as the writer nothing is read", async () => {
  const w = harness();
  await add(w, DAY);
  setWatchdogHost(null);
  await w.look();
  assert.deepEqual([w.world.reads.length, w.world.notices.length], [0, 0]);
  assert.deepEqual(await states(w), ["unreadable"]);
});

test("two looks at the same moment tell once", async () => {
  const w = harness();
  await add(w, DAY);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  await Promise.all([w.look(), w.look()]);
  assert.equal(w.world.notices.length, 1);
});

test("a rule removed while it is being read says nothing", async () => {
  const w = harness();
  const ruleId = await add(w, DAY);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  w.world.whileReading = () => w.call("watchdog.rules.remove", { ruleId });
  await w.look();
  assert.equal(w.world.notices.length, 0);
});

test("a day whose notice did not go out is told later, and the day told before it is not repeated", async () => {
  const w = harness();
  await add(w, DAY);
  for (const day of [0, 1]) w.world.spent.push({ at: NOW + day * 24 * HOUR, micros: usd(400 + day) });
  w.world.now = NOW + 2 * 24 * HOUR;
  w.world.failTitle = "$401 spent on 17 Dec";
  await w.look();
  await w.look();
  w.world.failTitle = "";
  await w.look();
  await w.look();
  assert.deepEqual(w.world.notices.map((n) => n.data.title), ["$400 spent on 16 Dec", "$401 spent on 17 Dec"]);
});

test("a writer who cannot read for a moment is not told the same thing twice", async () => {
  const w = harness();
  await add(w, DAY);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  await w.look();
  w.world.editors = [ADMIN];
  await w.look();
  w.world.editors = [ME, ADMIN];
  await w.look();
  assert.equal(w.world.notices.length, 1);
});

test("each day's notice has its own name, so an unread one does not swallow the next", async () => {
  const w = harness();
  await add(w, DAY);
  for (const day of [0, 1]) w.world.spent.push({ at: NOW + day * 24 * HOUR, micros: usd(400) });
  w.world.now = NOW + 24 * HOUR;
  await w.look();
  const names = w.world.notices.map((n) => (n as typeof n & { collapseKey: string }).collapseKey);
  assert.equal(names.length, 2);
  assert.notEqual(names[0], names[1]);
});

test("a day that was told and is over is not read again at every look", async () => {
  const w = harness();
  await add(w, DAY);
  w.world.spent.push({ at: NOW, micros: usd(400) });
  await w.look();
  w.world.now = NOW + 5 * 24 * HOUR;
  await w.look();
  w.world.reads = [];
  await w.look();
  assert.equal(w.world.reads.filter((r) => r.cap === "engine.spend.by_project").length, 1, "only the running day");
});
