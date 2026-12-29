// A quiet line that waits keeps its one button (status.ts "wait"): run it on the server, Continue, Try now, Undo, Unlock.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { q, settle } from "./test-boot.ts";

const NOW = 1797498000000;

async function line(data: Record<string, unknown>) {
  const sent: [string, unknown][] = [];
  const opened: SurfaceTarget[] = [];
  const message = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [{ type: "turn_status", v: 1, id: "b1", traceId: "t", data }] };
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [message], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "engine.turn.retry" || cap === "engine.placement.set" || cap === "files.restore") return (sent.push([cap, input]), Promise.resolve({}));
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => opened.push(t) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const row = (): VNode => (q(room, "ref") as VNode[])[0] as VNode;
  const buttons = (): string[] => findAll(row(), (v) => v.tag === "button").map(textOf);
  const press = async (): Promise<void> => {
    const b = findAll(row(), (v) => v.tag === "button")[0] as VNode;
    await room.act(b.act as string, (b.data ?? {}) as Record<string, string>);
    await settle();
  };
  return { sent, opened, buttons, press, words: () => textOf(row()) };
}

test("a chat waiting for your computer can be run on the server instead, once", async () => {
  const c = await line({ state: "device_wait" });
  assert.ok(c.words().includes("Your computer is off."));
  assert.deepEqual(c.buttons(), ["Run it on the server instead"]);
  await c.press();
  assert.deepEqual(c.sent, [["engine.placement.set", { threadId: "th_c", target: "space", once: true }]]);
  assert.deepEqual(c.buttons(), []);
});

test("a reply stopped for an update has Continue, which runs that turn again", async () => {
  const c = await line({ state: "stopped_for_update", text: "Stopped for an update.", turnId: "tr_1" });
  assert.deepEqual(c.buttons(), ["Continue"]);
  await c.press();
  assert.deepEqual(c.sent, [["engine.turn.retry", { turnId: "tr_1" }]]);
  assert.deepEqual(c.buttons(), []);
});

test("a full AI plan has Try now", async () => {
  const c = await line({ state: "queued", code: "provider.rate_limited", waits: NOW + 3600_000, turnId: "tr_2" });
  assert.deepEqual(c.buttons(), ["Try now"]);
  await c.press();
  assert.deepEqual(c.sent, [["engine.turn.retry", { turnId: "tr_2" }]]);
});

test("files moved to the Trash come back with Undo, each one", async () => {
  const c = await line({ state: "trashed", text: "Moved 2 files to Vyre's Trash.", fileIds: ["f_1", "f_2"] });
  assert.deepEqual(c.buttons(), ["Undo"]);
  await c.press();
  assert.deepEqual(c.sent.map(([cap, i]) => [cap, (i as { fileId: string }).fileId]), [["files.restore", "f_1"], ["files.restore", "f_2"]]);
  assert.deepEqual(c.buttons(), []);
});

test("a locked sign-in has Unlock, which opens the Vault", async () => {
  const c = await line({ state: "key_locked", text: "Answered by the Space's account. Yours is locked." });
  assert.deepEqual(c.buttons(), ["Unlock"]);
  await c.press();
  assert.deepEqual(c.opened, [{ kind: "vault" }]);
  assert.deepEqual(c.buttons(), ["Unlock"]);
});
