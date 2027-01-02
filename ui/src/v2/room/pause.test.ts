// Pause and Carry on in a project chat and on the goal page, through the live mapping and a fake call.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { createMaps } from "../goal/live.ts";
import { goalPane } from "../goal/view.ts";
import type { GoalSnap } from "../goal/queries.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;

/** A goal the fake engine keeps, so a press is seen in the next read. */
function engine(more: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const goal: Record<string, unknown> = { id: "goal_web", title: "New site", projectId: "prj_web", leadAgentId: "agt_mira", owner: "usr_me", helpers: [], permissions: [], finish: { kind: "text", line: "New site" }, progress: {}, rhythm: { every: "day" }, budget: {} as Record<string, number>, spentMicros: 0, createdAt: NOW - 1000, deadline: NOW + 1000, zone: "UTC", status: "active", mayControl: true, ...more };
  const answers: Record<string, () => unknown> = {
    "goals.get": () => ({ goal: { ...goal }, tasks: [], waiting: [], activity: [] }),
    "goals.pause": () => (Object.assign(goal, { status: "paused", pausedBy: "usr_me", pausedAt: NOW }), {}),
    "goals.resume": () => (Object.assign(goal, { status: "active", pausedBy: undefined, pausedAt: undefined }), {}),
    "projects.get": () => ({ project: { projectId: "prj_web", title: "New site", channelId: "chn_web" } }),
    "channels.get": () => ({ channel: { channelId: "chn_web", mainThreadId: "th_main", agents: [{ agentId: "agt_mira", mode: "lead" }] } }),
    "chat.messages.list": () => ({ messages: [], hasMore: false }),
    "threads.mark_read": () => ({ unread: 0 }),
    "projects.members.list": () => ({ members: [{ principal: "agt_mira", kind: "agent", role: "lead" }] }),
    "threads.list_with_state": () => ({ threads: [], total: 0 }),
    "agents.list": () => ({ agents: [] }),
  };
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: async (cap) => {
      calls.push(cap);
      const a = answers[cap];
      if (!a) throw new Error("unexpected " + cap);
      return a();
    },
  };
  return { client, calls };
}

async function goalHtml(more: Record<string, unknown>): Promise<string> {
  const e = engine(more);
  const p = createLiveProvider(e.client, createMaps((c, i) => e.client.call(c, i)), createTestClock(NOW));
  const snap = (await p.get("goal.snap", { id: "goal_web" })) as GoalSnap;
  return goalPane({ snap, pieces: [], notes: {}, board: { facts: [], decisions: [], questions: [] }, act: [], now: NOW }, { tab: "overview", open: {}, planOpen: {}, n: null, date: null, started: false, edit: -1, budEdit: "", capped: false, moved: {} });
}

async function room(more: Record<string, unknown> = {}, onOpen: SurfaceCtx["onOpen"] = () => {}) {
  const e = engine(more);
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "goal_web", theme: "light", data: createLiveProvider(e.client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen };
  const r = createRoom(ctx, () => {});
  r.setWidth(1200);
  await r.ready;
  await new Promise((done) => setImmediate(done));
  return { r, calls: e.calls, text: () => textOf(r.tree()), tree: () => JSON.stringify(r.tree()) };
}

test("a project chat pauses, says who paused and since when, and carries on", async () => {
  const { r, calls, text, tree } = await room();
  assert.doesNotMatch(tree(), /"act":"pause"/, "not a button of the head");
  await r.act("cmopen", {});
  assert.match(tree(), /"act":"pause"/);
  await r.act("pause", {});
  assert.ok(calls.includes("goals.pause"));
  assert.match(text(), /Paused by you since .*Nothing new starts until it carries on\./);
  assert.match(text(), /Carry on/);
  await r.act("cmopen", {});
  assert.match(tree(), /"cls":"rm-pop rm-chat/, "Chat options is open");
  assert.doesNotMatch(tree(), /"act":"pause"/);
  await r.act("resume", {});
  assert.ok(calls.includes("goals.resume"));
  assert.doesNotMatch(text(), /paused/);
  await r.act("cmopen", {});
  assert.match(tree(), /"act":"pause"/);
  r.destroy();
});

test("somebody who may not control it is told it is paused and offered no button", async () => {
  const { r, text, tree } = await room({ status: "paused", pausedBy: "usr_me", pausedAt: NOW, mayControl: false });
  await r.act("cmopen", {});
  assert.match(tree(), /"cls":"rm-pop rm-chat/, "Chat options is open");
  assert.match(text(), /Paused by you since /);
  assert.doesNotMatch(tree(), /"act":"(pause|resume)"/);
  r.destroy();
});

test("a used-up budget says so and offers no Carry on", async () => {
  const { r, text, tree } = await room({ status: "paused", statusReason: "The budget is used: 3 of 3 turns.", pausedAt: NOW });
  assert.match(text(), /the budget is used up\. Raise it to carry on\./);
  assert.doesNotMatch(tree(), /"act":"resume"/);
  r.destroy();
});

test("the goal page has the same button and line", async () => {
  const e = engine();
  const p = createLiveProvider(e.client, createMaps((c, i) => e.client.call(c, i)), createTestClock(NOW));
  const read = async () => (await p.get("goal.snap", { id: "goal_web" })) as GoalSnap;
  const html = async () => goalPane({ snap: await read(), pieces: [], notes: {}, board: { facts: [], decisions: [], questions: [] }, act: [], now: NOW }, { tab: "overview", open: {}, planOpen: {}, n: null, date: null, started: false, edit: -1, budEdit: "", capped: false, moved: {} });
  assert.match(await html(), /data-ga="pause"/);
  await p.act("goal.pause", { id: "goal_web" });
  const paused = await html();
  assert.match(paused, /Paused by you since /);
  assert.match(paused, /data-ga="resume"/);
  assert.doesNotMatch(paused, /data-ga="pause"/);
  await p.act("goal.resume", { id: "goal_web" });
  assert.doesNotMatch(await html(), /paused/);
});

test("a used-up budget has a button that opens the amount, in the chat and on the goal page", async () => {
  const out = { status: "paused", statusReason: "The budget is used: $1.24 of $1.00.", pausedAt: NOW, budget: { spendMicros: 1_000_000 }, spentMicros: 1_240_000 };
  const opened: unknown[] = [];
  const a = await room(out, (t) => opened.push(t));
  assert.match(a.text(), /Raise the budget/);
  await a.r.act("goal", { id: "goal_web", view: "budget" });
  assert.deepEqual(opened, [{ kind: "goal", id: "goal_web", view: "budget" }]);
  a.r.destroy();
  const page = await goalHtml(out);
  assert.match(page, /data-ga="edbud" data-k="money">Raise the budget</);
  assert.match(page, /\$1\.24 of \$1 is spent: an answer that is already running is always finished\./);
});

test("no button to raise the budget for somebody who may not, or when the turns are used up", async () => {
  const out = { status: "paused", pausedAt: NOW, spentMicros: 1_000_000 };
  for (const more of [
    { ...out, statusReason: "The budget is used: $1.00 of $1.00.", budget: { spendMicros: 1_000_000 }, mayControl: false },
    { ...out, statusReason: "The budget is used: 3 of 3 turns.", budget: { spendMicros: 5_000_000, turns: 3 }, turns: 3 },
  ]) {
    const a = await room(more);
    assert.match(a.text(), /the budget is used up/);
    assert.doesNotMatch(a.text(), /Raise the budget/);
    a.r.destroy();
    assert.doesNotMatch(await goalHtml(more), /Raise the budget/);
  }
});
