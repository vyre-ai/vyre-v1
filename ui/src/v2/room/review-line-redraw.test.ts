// A line under a reply that changes in place (an agent's file waits for your OK, then is saved) is drawn again on the open chat, not only after a reload.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
const WAITS = "Plan.txt is not saved to the folder yet. It waits for your OK.";
const SAVED = "Plan.txt is saved to the folder.";

test("an open chat says a file is saved once the change behind its line is allowed", async () => {
  let data: Record<string, unknown> = { state: "review", text: WAITS, changesetId: "chg_1", saved: SAVED };
  const listeners: (() => void)[] = [];
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [{ messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", blocks: [{ type: "turn_status", v: 1, id: "b0", traceId: "t", data }], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false }], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  assert.ok(textOf(room.tree()).includes(WAITS));
  data = { state: "note", text: SAVED };
  listeners.forEach((l) => l());
  await settle();
  const said = textOf(room.tree());
  assert.ok(said.includes(SAVED), "the saved line is drawn");
  assert.ok(!said.includes(WAITS), "the waiting line is gone");
});
