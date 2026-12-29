// A failed reply keeps its own way out (status.ts "next"): the Vault, the model menu, Install, run it somewhere else, turn on WSL.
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

async function failed(data: Record<string, unknown>) {
  const sent: [string, unknown][] = [];
  const opened: SurfaceTarget[] = [];
  const copied: string[] = [];
  const message = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [{ type: "turn_status", v: 1, id: "b1", traceId: "t", state: "failed", data: { state: "failed", turnId: "tr_1", ...data } }] };
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [message], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "engine.turn.retry" || cap === "engine.placement.set") return (sent.push([cap, input]), Promise.resolve({}));
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => opened.push(t), copy: (t) => (copied.push(t), Promise.resolve()) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const card = (): VNode => q(room, "failc")[0] as VNode;
  const all = (): VNode[] => findAll(card(), (v) => v.tag === "button");
  const buttons = (): string[] => all().map(textOf);
  const press = async (label: string): Promise<void> => {
    const b = all().find((v) => textOf(v) === label) as VNode;
    await room.act(b.act as string, (b.data ?? {}) as Record<string, string>);
    await settle();
  };
  return { room, sent, opened, copied, buttons, press };
}

test("a locked Vault is opened from the failed reply", async () => {
  const c = await failed({ code: "engine.vault_unreadable", message: "Your Vault is locked.", next: [{ key: "open_vault", label: "Open the Vault" }] });
  assert.deepEqual(c.buttons(), ["Open the Vault", "Try again"]);
  await c.press("Open the Vault");
  assert.deepEqual(c.opened, [{ kind: "vault" }]);
});

test("a reply that needs the server is run there, and only once", async () => {
  const c = await failed({ code: "engine.device_off", message: "Your computer is off.", next: [{ key: "run_on_server", label: "Run it on the server instead" }] });
  await c.press("Run it on the server instead");
  assert.deepEqual(c.sent, [["engine.placement.set", { threadId: "th_c", target: "space", once: true }], ["engine.turn.retry", { turnId: "tr_1" }]]);
  assert.ok(!c.buttons().includes("Run it on the server instead"));
});

test("a model the server cannot run offers another model or my computer", async () => {
  const c = await failed({ code: "engine.model_unavailable", message: "That model cannot run here.", next: [{ key: "pick_model", label: "Choose another model" }, { key: "run_on_my_computer", label: "Run it on my computer" }] });
  assert.deepEqual(c.buttons(), ["Choose another model", "Run it on my computer"]);
  await c.press("Run it on my computer");
  assert.deepEqual(c.sent, [["engine.placement.set", { threadId: "th_c", target: "device" }], ["engine.turn.retry", { turnId: "tr_1" }]]);
});

test("a missing engine has Install, which runs the reply again", async () => {
  const c = await failed({ code: "engine.cli_missing", program: "codex", message: "Codex is not installed here.", next: [{ key: "install:codex", label: "Install Codex" }], retryable: false });
  assert.deepEqual(c.buttons(), ["AI accounts", "Install Codex"]);
  await c.press("Install Codex");
  assert.deepEqual(c.sent, [["engine.turn.retry", { turnId: "tr_1" }]]);
});

test("turning on WSL copies the steps", async () => {
  const c = await failed({ code: "sandbox.wsl_off", message: "This computer needs WSL.", next: [{ key: "turn_on_wsl", label: "Turn on WSL (needs admin and a restart)" }] });
  await c.press("Turn on WSL (needs admin and a restart)");
  assert.ok(c.copied[0]!.includes("wsl --install"));
});
