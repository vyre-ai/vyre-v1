// A line in a chat that leads to another chat opens that chat at its own address, so a reload stays there and Back returns.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";

test("a line that leads to a chat outside this one\x27s list goes to that chat\x27s address", async () => {
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_old", kind: "chat", title: "Fee", agents: [], members: [], createdAt: 1 }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const opened: unknown[] = [];
  const clock = createTestClock(1);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_old", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => void opened.push(t) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await room.act("thread", { id: "th_channel" });
  assert.deepEqual(opened, [{ kind: "chat", id: "th_channel" }]);
});
