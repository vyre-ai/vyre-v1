// Calling an agent that is not in the chat: your message gets one line saying so, with Add for who may. Nobody is added without the press.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";

const NOW = 1797498000000;
const PEOPLE = [
  { id: "agt_mine", name: "Anna’s Assistant", kind: "agent" },
  { id: "agt_dex", name: "Dex", kind: "agent" },
  { id: "agt_clara", name: "Clara", kind: "agent" },
  { id: "usr_anna", name: "Anna Reyes", kind: "person" },
];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};

async function open(o: { calls: string[]; manages?: boolean; by?: string; principals?: unknown[]; project?: "manage" | "edit" | "unread" }) {
  const writes: { cap: string; input: Record<string, unknown> }[] = [];
  const here = ["agt_dex"];
  const row = () => ({ threadId: "th_c", kind: "channel", channelId: "ch_1", agents: here.map((agentId) => ({ agentId, mode: "listen" })), createdAt: NOW, title: "general" });
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_anna", name: "Anna Reyes" } : k === "principals" ? (o.principals ?? PEOPLE) : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [row()] });
      if (cap === "threads.get") return Promise.resolve({ thread: row() });
      if (cap === "chat.messages.list")
        return Promise.resolve({ messages: [{ messageId: "m1", threadSeq: 1, kind: "text", body: "look", author: { kind: "person", id: o.by ?? "usr_anna" }, createdAt: NOW, mentions: o.calls.map((id) => ({ kind: "agent", id })), blocks: [], attachments: [] }], hasMore: false });
      if (cap === "threads.mark_read") return Promise.resolve({ unread: 0 });
      // a member may not ask access.check about a channel; channels.get says whether they manage it
      if (cap === "access.check") return Promise.reject(new Error("permission.role_lacks_permission"));
      if (cap === "channels.get") return Promise.resolve({ channel: { id: "ch_1", mayManage: o.manages !== false, agents: [], mainThreadId: "th_c" } });
      if (cap === "projects.for_channel") return o.project === "unread" ? Promise.reject(new Error("network")) : Promise.resolve(o.project ? { projectId: "prj_1" } : {});
      if (cap === "access.reach") return Promise.resolve({ items: (input as { items: { type: string; id: string }[] }).items.map((x) => ({ ...x, level: x.type === "project" ? o.project : "reply" })) });
      if (cap === "channels.agents.add" || cap === "projects.members.set") {
        writes.push({ cap, input: input as Record<string, unknown> });
        here.push(String((input as Record<string, unknown>)[cap === "channels.agents.add" ? "agentId" : "principal"]));
        return Promise.resolve({});
      }
      if (cap === "chat.post") {
        writes.push({ cap, input: input as Record<string, unknown> });
        return Promise.resolve({});
      }
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  room.setWidth(1200);
  await room.ready;
  await settle();
  const page = (): string => JSON.stringify(room.tree());
  return { room, page, writes };
}

test("an agent you called that is not in the chat gets one line with Add, and Add adds it", async () => {
  const t = await open({ calls: ["agt_clara", "agt_dex"] });
  assert.match(t.page(), /Clara isn't in this chat/);
  assert.match(t.page(), /rm-absent/);
  assert.deepEqual(t.writes, [], "nobody is added without the press");
  await t.room.act("choose", { kind: "add-absent" });
  await settle();
  assert.deepEqual(t.writes[0], { cap: "channels.agents.add", input: { channelId: "ch_1", agentId: "agt_clara" } });
  assert.doesNotMatch(t.page(), /isn.t in this chat/);
});
test("the agent you add is asked to answer the message that named it, and nobody else is", async () => {
  const t = await open({ calls: ["agt_clara", "agt_dex"] });
  await t.room.act("choose", { kind: "add-absent" });
  await settle();
  assert.deepEqual(t.writes.map((w) => w.cap), ["channels.agents.add", "chat.post"]);
  const { threadId, replyTo, mentions, body } = t.writes[1]!.input;
  assert.deepEqual({ threadId, replyTo, mentions, body }, { threadId: "th_c", replyTo: "m1", mentions: [{ kind: "agent", id: "agt_clara" }], body: "@Clara" });
});
test("in a project's chat Add puts the agent on the project, not only in the chat", async () => {
  const t = await open({ calls: ["agt_clara"], project: "manage" });
  assert.match(t.page(), /Clara isn't in this project/);
  assert.deepEqual(t.writes, [], "a name alone adds nobody");
  await t.room.act("choose", { kind: "add-absent" });
  await settle();
  const { projectId, principal, role } = t.writes[0]!.input;
  assert.deepEqual([t.writes[0]!.cap, projectId, principal, role], ["projects.members.set", "prj_1", "agt_clara", "member"]);
  assert.deepEqual(t.writes.slice(1).map((w) => w.cap), ["chat.post"], "then it answers");
  assert.doesNotMatch(t.page(), /isn.t in this project/);
});
test("who may manage the chat but not the project's people gets no Add there", async () => {
  const t = await open({ calls: ["agt_clara"], project: "edit", manages: true });
  assert.match(t.page(), /Clara isn't in this project/);
  assert.doesNotMatch(t.page(), /add-absent/);
});
test("when it can not be read whether the chat is a project's, there is no Add that would only half work", async () => {
  const t = await open({ calls: ["agt_clara"], project: "unread" });
  assert.match(t.page(), /Clara isn't in this chat/);
  assert.doesNotMatch(t.page(), /add-absent/);
});
test("someone who may not add people here gets the line without Add", async () => {
  const t = await open({ calls: ["agt_clara"], manages: false });
  assert.match(t.page(), /Clara isn't in this chat/);
  assert.doesNotMatch(t.page(), /add-absent/);
});
test("no line for an agent who is here, your own Assistant, or somebody else's message", async () => {
  for (const o of [{ calls: ["agt_dex"] }, { calls: ["agt_mine"] }, { calls: ["agt_clara"], by: "usr_ben" }]) assert.doesNotMatch((await open(o)).page(), /isn.t in this chat/);
});
test("your own Assistant gets no line under the names the shell gives it: Assistant, or one you chose", async () => {
  for (const name of ["Assistant", "Ari"]) {
    const principals = [{ id: "agt_mine", name, kind: "agent", assistant: true }, ...PEOPLE.slice(1)];
    assert.doesNotMatch((await open({ calls: ["agt_mine"], principals })).page(), /isn.t in this chat/, name);
  }
});
