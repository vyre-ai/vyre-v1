// A full AI account asks above the box: go on with an account that has room, or wait for it.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx, SurfaceData } from "../surface.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { q, settle } from "./test-boot.ts";

const NOW = 1797498000000;

async function full(spare: number = 20) {
  const sent: [string, unknown][] = [];
  const message = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [{ type: "turn_status", v: 1, id: "b1", traceId: "t", data: { state: "failed", code: "provider.rate_limited", waits: NOW + 3600_000, turnId: "tr_1", account: "acc_c", accountName: "Claude" } }] };
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [message], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "engine.turn.retry") return (sent.push([cap, input]), Promise.resolve({}));
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const live = createLiveProvider(client, maps, clock);
  const data: SurfaceData = {
    ...live,
    get: (name: string, input?: unknown) => {
      if (name === "room.brain") return Promise.resolve({ agent: "agt_a", models: [{ id: "opus", name: "Opus" }], accounts: [{ id: "acc_c", name: "Claude", sub: "" }, { id: "acc_g", name: "ChatGPT", sub: "" }], model: "opus", account: "acc_c" });
      if (name === "room.ai.used") return Promise.resolve({ pct: spare });
      if (name === "room.ai.models") return Promise.resolve([{ id: "gpt", name: "GPT" }]);
      return live.get(name as never, input as never);
    },
    act: (name: string, input?: unknown) => (name === "room.brain.set" ? (sent.push([name, input]), Promise.resolve({})) : live.act(name as never, input as never)),
  } as SurfaceData;
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  await settle();
  const card = (): VNode | undefined => q(room, "askc")[0] as VNode | undefined;
  const options = (): VNode[] => (card() ? findAll(card() as VNode, (v) => v.tag === "button" && v.act !== "qaway") : []); // the answers: the cross every card has is not one
  const press = async (label: string): Promise<void> => {
    const b = options().find((v) => textOf(v).startsWith(label)) as VNode;
    await room.act(b.act as string, (b.data ?? {}) as Record<string, string>);
    await settle();
  };
  return { sent, options, press, card: () => (card() ? textOf(card() as VNode) : ""), line: () => textOf((q(room, "ref") as VNode[])[0] as VNode) };
}

test("a full account offers another with room, and going on with it moves the chat and runs the reply", async () => {
  const c = await full();
  assert.ok(c.card().includes("Your Claude account is full until "));
  assert.equal(c.options().length, 2);
  assert.ok(textOf(c.options()[0]!).startsWith("Go on with ChatGPT"));
  assert.ok(textOf(c.options()[0]!).includes("Has room now"));
  await c.press("Go on with ChatGPT");
  assert.deepEqual(c.sent.map(([cap]) => cap), ["room.brain.set", "engine.turn.retry"]);
  assert.equal((c.sent[0]![1] as { account: string }).account, "acc_g");
  assert.equal(c.card(), "");
});

test("waiting closes the card and the line still says when", async () => {
  const c = await full();
  assert.ok(textOf(c.options()[1]!).includes("By itself"));
  await c.press(textOf(c.options()[1]!).split("By")[0]!);
  assert.equal(c.card(), "");
  assert.deepEqual(c.sent, []);
  assert.ok(c.line().includes("usage limit"));
});

test("with no other account that has room there is no card", async () => {
  const c = await full(100);
  assert.equal(c.card(), "");
});
