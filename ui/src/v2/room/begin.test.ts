// A sentence begun for the person in the project's own message box ("Add a goal"): nothing is sent, and words already there stay.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";

const NOW = 1797498000000;
async function open(kept?: string) {
  const calls: string[] = [];
  const answers: Record<string, unknown> = {
    "projects.get": { project: { projectId: "prj_web", title: "New site", channelId: "chn_web" } },
    "channels.get": { channel: { channelId: "chn_web", mainThreadId: "th_main", agents: [{ agentId: "agt_mira", mode: "lead" }] } },
    "projects.members.list": { members: [{ principal: "agt_mira", kind: "agent", role: "lead" }] },
    "threads.list_with_state": { threads: [], total: 0 },
    "threads.list": { threads: [] },
    "chat.messages.list": { messages: [], hasMore: false },
    "threads.mark_read": { unread: 0 },
    "agents.list": { agents: [] },
  };
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: async (cap) => {
      calls.push(cap);
      if (!answers[cap]) throw new Error("unexpected " + cap);
      return answers[cap];
    },
  };
  const clock = createTestClock(NOW);
  const drafts = new Map<string, string>(kept ? [["th_main", kept]] : []);
  const room = createRoom({ view: "room", id: "prj_web", theme: "light", drafts, data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} }, () => {});
  return { room, calls, drafts };
}

test("asked while the chat is still opening, the sentence stands in the box and nothing is sent", async () => {
  const { room, calls, drafts } = await open();
  await room.begin("goal");
  assert.equal(room.state.draft, "Set a goal to ");
  assert.equal(room.takeFocus(), "field");
  assert.equal(drafts.get("th_main"), "Set a goal to ", "it is kept with this chat");
  assert.ok(!calls.includes("chat.send"));
});

test("words the person had typed stay, behind the beginning", async () => {
  const { room } = await open("Answer every customer the same day");
  await room.begin("goal");
  assert.equal(room.state.draft, "Set a goal to answer every customer the same day");
});

test("a guest's box is left alone", async () => {
  const { room } = await open("Hello");
  await room.ready;
  room.state.guest = "write" as never;
  await room.begin("goal");
  assert.equal(room.state.draft, "Hello");
});
