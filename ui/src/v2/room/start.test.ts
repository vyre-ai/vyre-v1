// Start for a goal that is still a draft: in the message that wrote it and above the message box, through the live mapping and a fake call.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
interface Opts { status?: string; may?: boolean; message?: boolean; refuse?: boolean; id?: string; permissions?: unknown[] }

async function room(o: Opts = {}) {
  const calls: { cap: string; input: unknown }[] = [];
  const goal: Record<string, unknown> = { id: "gol_web", title: "New site", projectId: "prj_web", leadAgentId: "agt_mira", status: o.status ?? "draft", mayControl: o.may ?? true, permissions: o.permissions ?? [] };
  const said = { messageId: "msg_1", threadId: "th_main", threadSeq: 1, kind: "agent", author: { kind: "agent", id: "agt_mira" }, body: "I wrote the plan.", createdAt: NOW - 1000, blocks: [{ type: "goal", data: { kind: "draft", goalId: "gol_web" } }] };
  const answers: Record<string, () => unknown> = {
    "goals.get": () => ({ goal: { ...goal }, tasks: [], waiting: [], activity: [] }),
    "goals.confirm": () => {
      if (o.refuse) throw new Error("Only the owner starts a goal.");
      goal["status"] = "active";
      return {};
    },
    "projects.get": () => ({ project: { projectId: "prj_web", title: "New site", channelId: "chn_web" } }),
    "channels.get": () => ({ channel: { channelId: "chn_web", mainThreadId: "th_main", agents: [{ agentId: "agt_mira", mode: "lead" }] } }),
    "chat.messages.list": () => ({ messages: o.message ? [said] : [], hasMore: false }),
    "threads.mark_read": () => ({ unread: 0 }),
    "projects.members.list": () => ({ members: [{ principal: "agt_mira", kind: "agent", role: "lead" }] }),
    "threads.list": () => ({ threads: [] }),
    "threads.list_with_state": () => ({ threads: [], total: 0 }),
    "agents.list": () => ({ agents: [] }),
  };
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: async (cap, input) => {
      calls.push({ cap, input });
      const a = answers[cap];
      if (!a) throw new Error("unexpected " + cap);
      return a();
    },
  };
  const clock = createTestClock(NOW);
  const opened: unknown[] = [];
  const ctx: SurfaceCtx = { view: "room", id: o.id ?? "gol_web", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => opened.push(t) };
  const r = createRoom(ctx, () => {});
  r.setWidth(1200);
  await r.ready;
  const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done)); };
  await settle();
  const starts = (): number => (JSON.stringify(r.tree()).match(/"act":"goal-start"/g) ?? []).length;
  return { r, calls, opened, settle, starts, text: () => textOf(r.tree()) };
}

test("a chat of a drafted goal says it is a draft and starts it with one press", async () => {
  const a = await room();
  assert.match(a.text(), /This is a draft\. Nothing runs yet\./);
  assert.equal(a.starts(), 1);
  await a.r.act("goal-start", { id: "gol_web" });
  await a.settle();
  assert.deepEqual(a.calls.filter((c) => c.cap === "goals.confirm").map((c) => c.input), [{ goalId: "gol_web" }]);
  assert.doesNotMatch(a.text(), /This is a draft/);
  assert.equal(a.starts(), 0);
  assert.deepEqual(a.opened, []);
  a.r.destroy();
});

test("the message that wrote the goal has Start, with Open goal beside it, and Start stands there once", async () => {
  const a = await room({ message: true });
  assert.equal(a.starts(), 1);
  assert.match(a.text(), /Start\s*Open goal/);
  await a.r.act("goal-start", { id: "gol_web" });
  await a.settle();
  assert.equal(a.starts(), 0);
  assert.match(a.text(), /Open goal/);
  a.r.destroy();
});

test("somebody who may not start it sees that it is a draft, and no button", async () => {
  const a = await room({ message: true, may: false });
  assert.equal(a.starts(), 0);
  assert.match(a.text(), /This is a draft\. Nothing runs yet\./);
  a.r.destroy();
});

test("a goal that runs has no Start", async () => {
  const a = await room({ status: "active", message: true });
  assert.equal(a.starts(), 0);
  assert.doesNotMatch(a.text(), /This is a draft/);
  a.r.destroy();
});

test("a refused Start says why and stays", async () => {
  const a = await room({ refuse: true });
  await a.r.act("goal-start", { id: "gol_web" });
  await a.settle();
  assert.match(a.text(), /Only the owner starts a goal\./);
  assert.equal(a.starts(), 1);
  a.r.destroy();
});

test("a chat opened alone offers Start in the message too", async () => {
  const a = await room({ id: "c:th_main", message: true });
  assert.equal(a.starts(), 1);
  a.r.destroy();
});

test("beside Start stands what it allows: above the message box, and in the message that wrote the goal", async () => {
  const permissions = [{ act: "send", target: "*", label: "Read the calendar" }];
  for (const message of [false, true]) {
    const a = await room({ message, permissions });
    assert.equal(a.text().match(/Start also allows this without asking: Send anything to anyone, noted as "Read the calendar"\./g)?.length, 1);
    a.r.destroy();
    const no = await room({ message, permissions, may: false });
    assert.doesNotMatch(no.text(), /also allows/);
    no.r.destroy();
  }
});
