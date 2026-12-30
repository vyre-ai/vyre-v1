// The daily look at work (ticket 688): what waits for this person in a company Space. Their own tasks and meetings only, no AI, no web search, nothing twice.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { contractErrors, harness, DANA, NOW } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import type { AgentsCtx } from "../projections.ts";

type Answer = ReturnType<typeof JSON.parse>;
const h = handlers as unknown as Record<string, (ctx: AgentsCtx, input: unknown) => Promise<Answer>>;
let n = 0;
const call = async (ctx: AgentsCtx, cap: string, input: Record<string, unknown> = {}): Promise<Answer> => {
  assert.deepEqual(contractErrors(cap, "in", input), [], `${cap}: input`);
  const out = await h[cap]!(ctx, input);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};

const DAY = 86_400_000;
type Obj = Record<string, unknown>;
const task = (id: string, title: string, more: Obj = {}): Obj => ({ id, title, state: "todo", kind: "task", assigned: { kind: "person", id: DANA }, due: NOW + DAY, updatedAt: NOW, ...more });
const meeting = (id: string, title: string, more: Obj = {}): Obj => ({ id, title, calendarId: "cal_work", startsAt: NOW + DAY, endsAt: NOW + DAY + 3_600_000, status: "confirmed", attendees: [{ email: "dana@acme.test" }, { email: "maya@acme.test" }], ...more });

interface World { hn: Harness; tasks: Obj[]; events: Obj[] }
function world(): World {
  const hn = harness();
  const w: World = { hn, tasks: [], events: [] };
  Object.assign(hn.world.handlers, {
    "spaces.get": () => ({ space: { kind: "team" } }),
    "tasks.list": () => ({ tasks: w.tasks }),
    "tasks.get": (i: { taskId: string }) => {
      const found = w.tasks.find((t) => t["id"] === i.taskId);
      if (!found) throw new Error("not found");
      return { task: found };
    },
    "calendar.list_calendars": () => ({ calendars: [{ id: "cal_work", personal: false }, { id: "cal_home", personal: true }] }),
    "calendar.list_events": (i: { calendarIds: string[] }) => ({ events: w.events.filter((e) => i.calendarIds.includes(e["calendarId"] as string)) }),
    "calendar.get_event": (i: { eventId: string }) => {
      const found = w.events.find((e) => e["id"] === i.eventId);
      if (!found) throw new Error("not found");
      return { event: found, mine: { email: "dana@acme.test", response: "accepted" } };
    },
  });
  return w;
}
const on = (w: World) => call(w.hn.ctx, "agents.look.set", { on: true, zone: "Asia/Bangkok" });
const run = (w: World) => call(w.hn.ctx, "agents.look.run", { idempotencyKey: `w${++n}` });
const lines = async (w: World): Promise<string[]> => ((await call(w.hn.ctx, "agents.look.get")).ideas as { text: string }[]).map((i) => i.text);
const nextDay = (w: World): void => { const real = w.hn.ctx.now(); (w.hn.ctx as { now: () => number }).now = () => real + DAY; };

test("at work it is off until turned on, and it says it is the work one", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer")];
  assert.deepEqual(await call(w.hn.ctx, "agents.look.get"), { available: true, work: true, on: false, ideas: [] });
  assert.deepEqual(await run(w), { ran: false, ideas: 0 });
  assert.equal(w.hn.world.calls.filter((c) => c.cap === "tasks.list").length, 0);
});

test("it brings a meeting, a deadline and stuck work, three at most, and asks no AI and no search", async () => {
  const w = world();
  w.tasks = [
    task("tsk_late", "File the return", { due: NOW - 2 * DAY }),
    task("tsk_due", "Send the offer"),
    task("tsk_stuck", "Fix the invoice", { state: "doing", due: undefined, updatedAt: NOW - 9 * DAY }),
  ];
  w.events = [meeting("evt_1", "Review with Maya")];
  await on(w);
  assert.deepEqual(await run(w), { ran: true, ideas: 3 });
  const got = await lines(w);
  assert.match(got.join("\n"), /File the return/);
  assert.match(got.join("\n"), /Review with Maya/);
  assert.match(got.join("\n"), /Send the offer/);
  assert.equal(w.hn.world.calls.filter((c) => /^(engine\.|computers\.|records\.)/.test(c.cap)).length, 0);
});

test("only work you do yourself: not what you check or approve, not a group's, not a colleague's", async () => {
  const w = world();
  w.tasks = [
    task("tsk_a", "Colleague's own", { assigned: { kind: "person", id: "usr_maya" } }),
    task("tsk_b", "You only check this", { assigned: { kind: "person", id: "usr_maya" }, reviewer: { kind: "person", id: DANA } }),
    task("tsk_c", "You only approve this", { assigned: { kind: "agent", id: "agt_x" }, approver: { kind: "person", id: DANA } }),
    task("tsk_d", "For the whole group", { assigned: { kind: "group", id: "grp_1" } }),
    task("tsk_e", "You took this one", { assigned: { kind: "group", id: "grp_1" }, takenBy: DANA }),
    task("tsk_f", "Maya took this one", { takenBy: "usr_maya" }),
  ];
  await on(w);
  await run(w);
  assert.deepEqual((await lines(w)).map((l) => l.replace(/^.*?: /, "")), ["You took this one."]);
});

test("a task somebody gave you says who you owe it to", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer", { createdBy: "usr_maya" }), task("tsk_2", "Own note", { createdBy: DANA })];
  (w.hn.world.handlers as Record<string, unknown>)["members.list"] = () => ({ people: [{ id: "usr_maya", name: "Maya Lane" }, { id: DANA, name: "Dana Reyes" }] });
  await on(w);
  await run(w);
  assert.deepEqual((await lines(w)).sort(), ["Due tomorrow, for Maya Lane: Send the offer.", "Due tomorrow: Own note."]);
});

test("a calendar marked Personal is left out", async () => {
  const w = world();
  w.events = [meeting("evt_p", "Doctor", { calendarId: "cal_home" })];
  await on(w);
  assert.deepEqual(await run(w), { ran: true, ideas: 0 });
});

test("a cancelled meeting, one you have not accepted, and one with nobody else are left out", async () => {
  const w = world();
  w.events = [meeting("evt_c", "Cancelled", { status: "canceled" }), meeting("evt_s", "Just me", { attendees: [{ email: "dana@acme.test" }] })];
  await on(w);
  assert.deepEqual(await run(w), { ran: true, ideas: 0 });
  const v = world();
  v.events = [meeting("evt_i", "Invitation from anybody")];
  (v.hn.world.handlers as Record<string, unknown>)["calendar.get_event"] = () => ({ event: v.events[0], mine: { email: "dana@acme.test", response: "needsAction" } });
  await on(v);
  assert.deepEqual(await run(v), { ran: true, ideas: 0 });
});

test("a kept line goes once the task or meeting is done, moved, cancelled or no longer yours to open", async () => {
  const gone: [string, (w: World) => void][] = [
    ["done", (w) => { w.tasks = [{ ...w.tasks[0]!, state: "done" }]; w.events = []; }],
    ["given to somebody else", (w) => { w.tasks = [{ ...w.tasks[0]!, assigned: { kind: "person", id: "usr_maya" } }]; w.events = []; }],
    ["moved", (w) => { w.tasks = [{ ...w.tasks[0]!, due: NOW + 20 * DAY }]; w.events = [{ ...w.events[0]!, startsAt: NOW + 5 * DAY }]; }],
    ["cancelled", (w) => { w.tasks = []; w.events = [{ ...w.events[0]!, status: "canceled" }]; }],
    ["no longer readable", (w) => { w.tasks = []; w.events = []; }],
    ["moved to the Personal calendar", (w) => { w.tasks = []; w.events = [{ ...w.events[0]!, calendarId: "cal_home" }]; }],
  ];
  for (const [why, change] of gone) {
    const w = world();
    w.tasks = [task("tsk_1", "Send the offer")];
    w.events = [meeting("evt_1", "Review")];
    await on(w);
    await run(w);
    assert.equal((await lines(w)).length, 2);
    change(w);
    assert.deepEqual(await lines(w), [], why);
  }
});

test("a new name shows as it is now, as plain words with nothing to press but the card's own", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer")];
  await on(w);
  await run(w);
  w.tasks = [{ ...w.tasks[0]!, title: "<a href=x>now</a>" }];
  const got = (await call(w.hn.ctx, "agents.look.get")).ideas as { text: string; url?: string }[];
  assert.match(got[0]!.text, /<a href=x>now<\/a>/);
  assert.equal(got[0]!.url, undefined);
});

test("the same thing is not brought twice, and a quiet day stays quiet", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer", { due: NOW + DAY })];
  await on(w);
  assert.deepEqual(await run(w), { ran: true, ideas: 1 });
  nextDay(w);
  assert.deepEqual(await run(w), { ran: true, ideas: 0 });
  assert.deepEqual(await lines(w), []);
});

test("a read that fails is not a quiet day: the day is given back", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer")];
  await on(w);
  const all = w.hn.world.handlers as Record<string, unknown>;
  const fine = all["tasks.list"];
  all["tasks.list"] = () => { throw new Error("busy"); };
  await assert.rejects(run(w));
  all["tasks.list"] = fine;
  assert.deepEqual(await run(w), { ran: true, ideas: 1 });
});

test("an agent can neither turn it on nor read it", async () => {
  const w = world();
  const agent = { ...w.hn.ctx, principal: { kind: "agent", id: "agt_1" } } as unknown as AgentsCtx;
  await assert.rejects(h["agents.look.set"]!(agent, { on: true }));
  await assert.rejects(h["agents.look.get"]!(agent, {}));
});

test("a task you archive or snooze leaves the card, and is not brought", async () => {
  for (const put of [{ archived: { at: NOW, by: DANA, code: "hand", why: "" } }, { snoozedUntil: NOW + 10 * DAY }]) {
    const w = world();
    w.tasks = [task("tsk_1", "Send the offer")];
    await on(w);
    await run(w);
    w.tasks = [{ ...w.tasks[0]!, ...put }];
    assert.deepEqual(await lines(w), []);
    const v = world();
    v.tasks = [task("tsk_1", "Send the offer", put)];
    await on(v);
    assert.deepEqual(await run(v), { ran: true, ideas: 0 });
  }
});

test("a shared calendar full of other people's earlier meetings does not hide your own", async () => {
  const w = world();
  w.events = [...Array.from({ length: 105 }, (_, i) => meeting(`evt_o${i}`, "Theirs", { startsAt: NOW + 3_600_000 + i })), meeting("evt_mine", "Your review")];
  const all = w.hn.world.handlers as Record<string, unknown>;
  all["calendar.list_events"] = (i: { limit: number; cursor?: string }) => {
    const at = Number(i.cursor ?? 0), size = Math.min(i.limit, 100);
    return { events: w.events.slice(at, at + size), ...(at + size < w.events.length ? { next: String(at + size) } : {}) };
  };
  all["calendar.get_event"] = (i: { eventId: string }) => ({ event: w.events.find((e) => e["id"] === i.eventId), ...(i.eventId === "evt_mine" ? { mine: { email: "dana@acme.test", response: "accepted" } } : { own: false }) });
  await on(w);
  assert.deepEqual(await run(w), { ran: true, ideas: 1 });
  assert.match((await lines(w))[0]!, /Your review/);
});

test("a meeting you neither made nor were invited to, and a repeating one, are no news", async () => {
  for (const got of [{ own: false }, { mine: { email: "dana@acme.test", response: "accepted" }, repeats: { every: "week" } }]) {
    const w = world();
    w.events = [meeting("evt_1", "Review")];
    (w.hn.world.handlers as Record<string, unknown>)["calendar.get_event"] = () => ({ event: w.events[0], ...got });
    await on(w);
    assert.deepEqual(await run(w), { ran: true, ideas: 0 });
  }
});

test("a kept line whose date has moved is not shown, even while still coming up", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer")];
  w.events = [meeting("evt_1", "Review")];
  await on(w);
  await run(w);
  w.tasks = [{ ...w.tasks[0]!, due: NOW + DAY - 3_600_000 }];
  w.events = [{ ...w.events[0]!, startsAt: NOW + DAY + 3_600_000 }];
  assert.deepEqual(await lines(w), []);
});

test("turned off while a look runs, nothing is kept; a card that is off shows nothing", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer")];
  await on(w);
  (w.hn.world.handlers as Record<string, unknown>)["tasks.list"] = async () => {
    await call(w.hn.ctx, "agents.look.set", { on: false, zone: "Asia/Bangkok" });
    return { tasks: w.tasks };
  };
  assert.deepEqual(await run(w), { ran: true, ideas: 0 });
  assert.equal(w.hn.ctx.db.all("SELECT 1 AS x FROM agents_idea").length, 0);
  const v = world();
  v.tasks = [task("tsk_1", "Send the offer")];
  await on(v);
  await run(v);
  await call(v.hn.ctx, "agents.look.set", { on: false, zone: "Asia/Bangkok" });
  assert.deepEqual(await lines(v), []);
});

test("only your own kept lines are read, and no title is kept with them", async () => {
  const w = world();
  w.tasks = [task("tsk_1", "Send the offer")];
  await on(w);
  await run(w);
  assert.deepEqual(w.hn.ctx.db.all("SELECT text FROM agents_idea").map((r) => (r as { text: string }).text), [""]);
  w.tasks.push(task("tsk_2", "Also yours to open"));
  w.hn.ctx.db.run("INSERT INTO agents_idea (id, personId, day, text, why, url, mark, createdAt, about) SELECT 'ida_other', 'usr_maya', day, '', why, NULL, NULL, createdAt, ? FROM agents_idea", `task:tsk_2:${NOW + DAY}`);
  assert.deepEqual(await lines(w), ["Due tomorrow: Send the offer."]);
});

test("a calendar list that cannot be read is not a quiet day", async () => {
  const w = world();
  w.events = [meeting("evt_1", "Review")];
  await on(w);
  const all = w.hn.world.handlers as Record<string, unknown>;
  const fine = all["calendar.list_calendars"];
  all["calendar.list_calendars"] = () => { throw new Error("busy"); };
  await assert.rejects(run(w));
  all["calendar.list_calendars"] = fine;
  assert.deepEqual(await run(w), { ran: true, ideas: 1 });
});
