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

async function open(o: { calls: string[]; manages?: boolean; by?: string; principals?: unknown[] }) {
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
      if (cap === "channels.agents.add") {
        writes.push({ cap, input: input as Record<string, unknown> });
        here.push((input as { agentId: string }).agentId);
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
  assert.deepEqual(t.writes, [{ cap: "channels.agents.add", input: { channelId: "ch_1", agentId: "agt_clara" } }]);
  assert.doesNotMatch(t.page(), /in this chat/);
});
test("someone who may not add people here gets the line without Add", async () => {
  const t = await open({ calls: ["agt_clara"], manages: false });
  assert.match(t.page(), /Clara isn't in this chat/);
  assert.doesNotMatch(t.page(), /add-absent/);
});
test("no line for an agent who is here, your own Assistant, or somebody else's message", async () => {
  for (const o of [{ calls: ["agt_dex"] }, { calls: ["agt_mine"] }, { calls: ["agt_clara"], by: "usr_ben" }]) assert.doesNotMatch((await open(o)).page(), /in this chat/);
});
test("your own Assistant gets no line under the names the shell gives it: Assistant, or one you chose", async () => {
  for (const name of ["Assistant", "Ari"]) {
    const principals = [{ id: "agt_mine", name, kind: "agent", assistant: true }, ...PEOPLE.slice(1)];
    assert.doesNotMatch((await open({ calls: ["agt_mine"], principals })).page(), /in this chat/, name);
  }
});
