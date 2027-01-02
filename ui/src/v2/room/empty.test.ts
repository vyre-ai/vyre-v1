// A chat nobody has written in says who gets the first message: the lead, else your own agent, else how to call someone.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
const said = (messageId: string, threadSeq: number, id: string, body: string) => ({ messageId, threadSeq, author: { kind: id.startsWith("agt_") ? "agent" : "person", id }, kind: "text", body, blocks: [], createdAt: NOW - 900 + threadSeq });

async function boot(opts: { messages?: unknown[]; lead?: string; agents?: boolean; refuse?: string; threads?: unknown[]; start?: string[]; noMain?: boolean; private?: boolean; askFails?: number; view?: string; own?: unknown; goal?: Record<string, unknown>; goals?: { status: string; leadAgentId: string }[] } = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const now = { lead: opts.lead, askFails: opts.askFails ?? 0 };
  const messages = opts.messages ?? [];
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    // the goal still names an agent, but the main chat has no lead, so nobody answers there
    "goals.get": () => ({ goal: { id: "goal_web", projectId: "prj_web", leadAgentId: "agt_mira", ...opts.goal } }),
    "goals.list": () => ({ goals: opts.goals ?? [] }),
    "agents.list": () => (opts.own instanceof Error ? Promise.reject(opts.own) : { agents: opts.own ? [opts.own] : [] }),
    "projects.get": () => ({ project: { projectId: "prj_web", title: "New site", channelId: "chn_web" } }),
    "channels.get": () => ({ channel: { channelId: "chn_web", ...(opts.noMain ? {} : { mainThreadId: "th_main" }), agents: now.lead ? [{ agentId: now.lead, mode: "lead" }] : [{ agentId: "agt_mira", mode: "listen" }] } }),
    "projects.members.list": () => ({ members: [{ principal: "agt_mira", kind: "agent", role: "member" }] }),
    "threads.list_with_state": () => ({ threads: opts.threads ?? [], total: 0 }),
    "chat.messages.list": () => ({ messages, hasMore: false }),
    "threads.mark_read": () => ({ unread: 0 }),
    "projects.members.set": () => (opts.refuse ? Promise.reject(new Error(opts.refuse)) : {}),
    "chat.post": () => (now.askFails-- > 0 ? Promise.reject(new Error("Could not send that.")) : { message: { messageId: "m9" } }),
  };
  const agents = opts.agents === false ? [] : [{ id: "agt_otto", name: "Otto Reyes", kind: "agent" }, { id: "agt_mira", name: "Mira", kind: "agent" }, ...(opts.private ? [{ id: "agt_hers", name: "Ana’s Assistant", kind: "agent", private: true }, { id: "agt_shut", name: "Payroll", kind: "agent", hidden: true }] : [])];
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [...agents, { id: "usr_ana", name: "Ana", kind: "person" }] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      const a = answers[cap];
      return a ? Promise.resolve(a(input as Record<string, unknown>)) : Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: opts.view ?? "room", id: "goal_web", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {}, ...(opts.start ? { start: opts.start } : {}) };
  const room = createRoom(ctx, () => {});
  room.setWidth(1200);
  await room.ready;
  const of = (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input);
  return { room, of, now, text: () => textOf(room.tree()) };
}

const START = "No messages yet. Start with the box below.";
const NOBODY = "Nobody leads this project yet";
const OTTO = { agentId: "agt_otto", name: "Otto Reyes", kind: "assistant" };
/** the read of your own agent is not waited for by the room */
const settle = () => new Promise((r) => setImmediate(r));

test("the lead will answer, and your own agent is not asked for", async () => {
  const { text, of } = await boot({ lead: "agt_mira", own: OTTO });
  await settle();
  assert.ok(text().includes("Mira will answer."));
  assert.ok(text().includes(START));
  assert.equal(of("agents.list").length, 0);
});

test("nobody leads: your own agent answers, and the page says why", async () => {
  const { text } = await boot({ own: OTTO });
  await settle();
  assert.ok(text().includes("Otto Reyes will answer."));
  assert.ok(text().includes(NOBODY));
});

test("nobody leads and you have no agent: how to call someone, and no promise", async () => {
  const { text } = await boot();
  await settle();
  assert.ok(text().includes("Write @ and a name to ask someone."));
  assert.ok(!text().includes("will answer"));
});

test("a goal with a lead: the page never says nobody leads, and says where the lead answers", async () => {
  const goals = [{ status: "active", leadAgentId: "agt_mira" }, { status: "done", leadAgentId: "agt_otto" }];
  const mine = (await boot({ own: OTTO, goals })), none = await boot({ goals });
  await settle();
  assert.ok(mine.text().includes("Otto Reyes will answer.") && mine.text().includes("Mira leads the goal, in the goal’s own chat. Here your own agent answers."));
  assert.ok(none.text().includes("Mira leads the goal, in the goal’s own chat.") && none.text().includes("Write @ and a name to ask someone here."));
  const own = await boot({ own: OTTO, goals: [{ status: "active", leadAgentId: "agt_otto" }] });
  await settle();
  assert.ok(own.text().includes("Otto Reyes will answer."));
  for (const r of [mine, none, own]) assert.ok(!r.text().includes(NOBODY));
});

test("goals that are over, or led by different agents, name no lead", async () => {
  for (const goals of [[{ status: "done", leadAgentId: "agt_mira" }], [{ status: "active", leadAgentId: "agt_mira" }, { status: "active", leadAgentId: "agt_otto" }]]) {
    const { text } = await boot({ own: OTTO, goals });
    await settle();
    assert.ok(text().includes(NOBODY));
  }
});

test("when your own agent could not be read, nothing is claimed", async () => {
  const { text } = await boot({ own: new Error("fetch failed") });
  await settle();
  assert.ok(!text().includes(NOBODY));
  assert.ok(!text().includes("will answer"));
});

test("a paused project promises no answer", async () => {
  const { room, text } = await boot({ lead: "agt_mira", goal: { status: "paused", pausedBy: "usr_ana" } });
  await settle();
  assert.equal(room.state.pause?.paused, true);
  assert.ok(text().includes("No messages yet."));
  assert.ok(!text().includes("will answer"));
});

test("nothing is said once there are words, while someone writes, while opening, or in a closed thread", async () => {
  assert.ok(!(await boot({ lead: "agt_mira", messages: [said("m1", 1, "usr_me", "Hi")] })).text().includes("will answer"));
  const { room, text } = await boot({ lead: "agt_mira" });
  room.state.live = { by: "agt_mira", text: "Mira is writing" };
  assert.ok(!text().includes("will answer"));
  room.state.live = null;
  room.state.opening = true;
  assert.ok(!text().includes("will answer"));
  room.state.opening = false;
  assert.ok(text().includes("will answer"));
  room.state.threads = room.state.threads.map((t) => ({ ...t, status: "done" as const }));
  assert.ok(!text().includes("will answer"));
});

test("a colleague gets the message; a guest is told no names, and one who only reads is told nothing", async () => {
  const { room, text } = await boot({ lead: "agt_mira" });
  room.state.composer = { ...room.state.composer!, lead: "", to: "usr_ana" };
  assert.ok(text().includes("Ana gets your message."));
  room.state.guest = "reply";
  assert.ok(text().includes(START) && !text().includes("Ana gets"));
  room.state.guest = "view";
  assert.ok(!text().includes("No messages yet"));
});
