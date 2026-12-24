// A reply that could not be made because of the AI account says so and leads somewhere: to the AI accounts, and to trying again.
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

async function failed(data: Record<string, unknown>, after: string = "") {
  const sent: unknown[] = [];
  const opened: SurfaceTarget[] = [];
  const msg = { messageId: "m2", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", blocks: [{ type: "turn_status", v: 1, id: "b1", traceId: "t", state: "failed", data: { state: "failed", turnId: "tr_1", ...data } }], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [msg, ...(after ? [{ ...msg, messageId: "m3", threadSeq: 2, body: after, blocks: [] }] : [])], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "engine.turn.retry") return (sent.push(input), Promise.resolve({}));
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => opened.push(t) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const card = (): VNode => q(room, "failc")[0] as VNode;
  const press = async (act: string): Promise<void> => {
    const b = findAll(card(), (v) => v.act === act)[0] as VNode;
    await room.act(act, (b.data ?? {}) as Record<string, string>);
    await settle();
  };
  const buttons = (): string[] => findAll(card(), (v) => v.tag === "button").map(textOf);
  return { sent, opened, press, buttons };
}

test("a refused AI sign-in offers the AI accounts and Try again", async () => {
  const c = await failed({ code: "provider.auth_failed", message: "Your AI account needs you to sign in again.", retryable: false });
  assert.deepEqual(c.buttons(), ["AI accounts", "Try again"]);
  await c.press("ai");
  assert.deepEqual(c.opened, [{ kind: "sys", id: "ai" }]);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_1" }]);
});

test("a failure that has nothing to do with the AI account offers only what it can do", async () => {
  const c = await failed({ code: "engine.cli_error", message: "The engine stopped before it replied.", retryable: true });
  assert.deepEqual(c.buttons(), ["Try again"]);
});

test("once the agent has answered after it, the old failure no longer offers Try again", async () => {
  const c = await failed({ code: "engine.no_account", message: "Connect your AI to get replies.", retryable: false }, "Here is the file.");
  assert.deepEqual(c.buttons(), ["AI accounts"]);
});
