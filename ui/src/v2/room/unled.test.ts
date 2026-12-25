// A project nobody leads: the screen says so under your unanswered message, lists the agents there, and the one you pick leads and answers it.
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
const LINE = "Nobody leads this project. Pick a lead";
const said = (messageId: string, threadSeq: number, id: string, body: string) => ({ messageId, threadSeq, author: { kind: id.startsWith("agt_") ? "agent" : "person", id }, kind: "text", body, blocks: [], createdAt: NOW - 900 + threadSeq });

async function boot(opts: { messages?: unknown[]; lead?: string; agents?: boolean; refuse?: string; threads?: unknown[]; start?: string[]; noMain?: boolean; private?: boolean; askFails?: number; view?: string } = {}) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const now = { lead: opts.lead, askFails: opts.askFails ?? 0 };
  const messages = opts.messages ?? [said("m1", 1, "usr_me", "Who looks at the form?")];
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    // the goal still names an agent, but the main chat has no lead, so nobody answers there
    "goals.get": () => ({ goal: { id: "goal_web", projectId: "prj_web", leadAgentId: "agt_mira" } }),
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

test("the message box shows no agent as the lead when nobody leads", async () => {
  const { room } = await boot();
  assert.equal(room.state.composer?.lead, "");
  assert.doesNotMatch(JSON.stringify(room.tree()), /rm-lead/);
});

test("your unanswered message says nobody leads; with a lead, an answer, or a name in it, nothing is said", async () => {
  assert.ok((await boot()).text().includes(LINE));
  assert.ok(!(await boot({ lead: "agt_mira" })).text().includes(LINE), "somebody leads");
  assert.ok(!(await boot({ messages: [said("m1", 1, "usr_me", "Hi"), said("m2", 2, "agt_mira", "Hello")] })).text().includes(LINE), "answered");
  assert.ok(!(await boot({ messages: [said("m1", 1, "usr_ana", "Hi")] })).text().includes(LINE), "somebody else's message");
  assert.ok(!(await boot({ messages: [said("m1", 1, "usr_me", "@Otto can you look?")] })).text().includes(LINE), "an agent was named");
  assert.ok(!(await boot({ messages: [said("m1", 1, "usr_me", "@Ana lunch?")] })).text().includes(LINE), "said to a person");
});

test("no line while an agent is writing, or under a message that a thread carries on", async () => {
  const { room, text } = await boot();
  room.state.live = { by: "agt_mira", text: "Mira is writing" };
  assert.ok(!text().includes(LINE));
  const carried = await boot({ threads: [{ threadId: "th_f", kind: "chat", title: "Form", agents: [], members: [], createdAt: NOW, listed: true, planMode: false, projectId: "prj_web", parentThreadId: "th_main", parentMessageId: "m1" }] });
  assert.ok(!carried.text().includes(LINE));
});

const row = { threadId: "th_f", kind: "chat", title: "Form", agents: [], members: [], createdAt: NOW, listed: true, planMode: false, projectId: "prj_web" };

test("a message your own Assistant takes, or a copy from a thread, asks for no lead", async () => {
  const own = said("m1", 1, "usr_me", "Who looks at the form?");
  assert.ok(!(await boot({ messages: [{ ...own, mentions: [{ kind: "agent", id: "agt_mira" }] }] })).text().includes(LINE), "the server named the Assistant on it");
  assert.ok(!(await boot({ messages: [{ ...own, blocks: [{ type: "from_thread", v: 1, id: "b1", data: {}, state: "done" }] }] })).text().includes(LINE), "a copy");
});

test("a thread with one agent in it is answered by that agent, so it asks for no lead", async () => {
  const one = await boot({ start: ["thread:th_f"], threads: [{ ...row, agents: [{ agentId: "agt_mira", mode: "listen" }] }] });
  assert.equal(one.room.state.view?.thread.id, "th_f");
  assert.ok(!one.text().includes(LINE));
});

const settle = async (): Promise<void> => { for (let i = 0; i < 100; i++) await Promise.resolve(); };

test("a link to one thread of a project opens that thread, and going on to another follows the address", async () => {
  const { room } = await boot({ view: "th_f", threads: [row] });
  assert.equal(room.state.view?.thread.id, "th_f", "the address named it");
  room.setCtx({ view: "home" });
  await settle();
  assert.equal(room.state.view?.thread.id, "th_main", "back to the project alone is the main chat");
  room.setCtx({ view: "th_f" });
  await settle();
  assert.equal(room.state.view?.thread.id, "th_f");
  room.setCtx({ theme: "dark" });
  await settle();
  assert.equal(room.state.view?.thread.id, "th_f", "a change of look moves nobody");
});

test("a thread that is done asks for no lead; the same thread while it is open does", async () => {
  const done = await boot({ start: ["thread:th_f"], threads: [{ ...row, closedAt: NOW }] });
  assert.equal(done.room.state.view?.thread.id, "th_f");
  assert.ok(!done.text().includes(LINE));
  assert.ok((await boot({ start: ["thread:th_f"], threads: [row] })).text().includes(LINE));
});

test("a project with no main chat and no threads still names no agent as its lead", async () => {
  assert.equal((await boot({ noMain: true })).room.state.composer?.lead, "");
});

test("two quick presses pick one lead: the list closes at the first", async () => {
  const { room, text } = await boot();
  await room.act("pop", { kind: "first-lead" });
  const picking = room.act("choose", { kind: "first-lead", id: "agt_otto" });
  assert.doesNotMatch(text(), /Otto Reyes/);
  await picking;
});

test("the agent you pick leads the project and is asked to answer that message", async () => {
  const { room, of, text } = await boot();
  assert.doesNotMatch(text(), /Otto Reyes/);
  await room.act("pop", { kind: "first-lead" });
  assert.match(text(), /Mira.*Otto Reyes/, "the project's own agents come first");
  assert.doesNotMatch(text(), /Ana/, "a person is not offered");
  await room.act("choose", { kind: "first-lead", id: "agt_otto" });
  const set = of("projects.members.set");
  assert.equal(set.length, 1);
  assert.deepEqual([set[0]?.["projectId"], set[0]?.["principal"], set[0]?.["role"]], ["prj_web", "agt_otto", "lead"]);
  const post = of("chat.post");
  assert.equal(post.length, 1);
  assert.deepEqual([post[0]?.["threadId"], post[0]?.["replyTo"], post[0]?.["body"], post[0]?.["mentions"]], ["th_main", "m1", "@Otto", [{ kind: "agent", id: "agt_otto" }]]);
  assert.equal(room.state.composer?.lead, "agt_otto");
  assert.ok(!text().includes(LINE));
});

test("somebody who may not choose the lead is told so, and nobody is asked", async () => {
  const { room, of, text } = await boot({ refuse: "Only a lead of this project can do that." });
  await room.act("pop", { kind: "first-lead" });
  await room.act("choose", { kind: "first-lead", id: "agt_otto" });
  assert.match(text(), /Only a lead of this project can do that\./);
  assert.equal(of("chat.post").length, 0);
  assert.equal(room.state.composer?.lead, "");
  assert.ok(text().includes(LINE));
});

test("a company with no agents says so instead of an empty list, and Escape closes it", async () => {
  const { room, text } = await boot({ agents: false });
  await room.act("pop", { kind: "first-lead" });
  assert.match(text(), /No agents yet/);
  assert.equal(room.key("menu", "Escape"), true);
  assert.doesNotMatch(text(), /No agents yet/);
});

test("an agent that belongs to somebody else, or that you may not use, is not offered", async () => {
  const { room, text } = await boot({ private: true });
  await room.act("pop", { kind: "first-lead" });
  assert.match(text(), /Otto Reyes/);
  assert.doesNotMatch(text(), /Assistant|Payroll/);
});

test("somebody else picked a lead meanwhile: that lead stays, and one press asks them", async () => {
  const { room, of, now, text } = await boot();
  now.lead = "agt_mira";
  await room.act("pop", { kind: "first-lead" });
  await room.act("choose", { kind: "first-lead", id: "agt_otto" });
  assert.equal(of("projects.members.set").length, 0, "nobody is replaced");
  assert.equal(of("chat.post").length, 0, "the agent you did not choose is not asked by itself");
  assert.equal(room.state.composer?.lead, "agt_mira");
  assert.match(text(), /Ask Mira to answer/);
  await Promise.all([room.act("choose", { kind: "ask-lead" }), room.act("choose", { kind: "ask-lead" })]);
  const post = of("chat.post");
  assert.equal(post.length, 1, "two quick presses ask once");
  assert.deepEqual([post[0]?.["replyTo"], post[0]?.["mentions"]], ["m1", [{ kind: "agent", id: "agt_mira" }]]);
  assert.doesNotMatch(text(), /Ask Mira to answer/);
});

test("the lead is picked but asking them fails: the message can still be handed to them", async () => {
  const { room, of, text } = await boot({ askFails: 1 });
  await room.act("pop", { kind: "first-lead" });
  await room.act("choose", { kind: "first-lead", id: "agt_otto" });
  assert.match(text(), /Could not send that\./);
  assert.match(text(), /Ask Otto Reyes to answer/);
  await room.act("choose", { kind: "ask-lead" });
  assert.equal(of("chat.post").length, 2);
  assert.equal(of("projects.members.set").length, 1, "the lead is not set again");
  assert.doesNotMatch(text(), /Ask Otto Reyes to answer/);
});
