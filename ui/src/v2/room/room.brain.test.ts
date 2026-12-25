// The model and AI account buttons on the product: the lists come from the engine, a pick is written at once, another account can be connected.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";

const NOW = 1797498000000;

function fake(): { client: LiveClient; calls: { cap: string; input: unknown }[] } {
  const calls: { cap: string; input: unknown }[] = [];
  const member = { agentId: "agt_mira", mode: "lead", model: "opus", provider: "anthropic", accountRef: "acc_work" };
  const row = {
    threadId: "th_1",
    kind: "chat",
    title: "Pricing page",
    agents: [member],
    members: [],
    createdAt: NOW - 3_600_000,
    lastMessageAt: NOW - 600_000,
    unread: 0,
    scopeType: "project",
    scopeId: "calls",
    listed: true,
    planMode: false,
  };
  const accounts = [
    {
      ref: "acc_work",
      provider: "anthropic",
      title: "Claude",
      name: "Work",
      kind: "subscription",
      mine: true,
      status: "ok",
    },
    { ref: "acc_oai", provider: "openai", title: "ChatGPT", kind: "subscription", mine: false, status: "ok" },
    { ref: "acc_old", provider: "openai", title: "Old key", kind: "api_key", mine: true, status: "failed" },
  ];
  const lists: Record<string, unknown[]> = {
    acc_work: [
      { provider: "anthropic", model: "opus", title: "Opus", allowed: true },
      { provider: "anthropic", model: "sonnet", title: "Sonnet", allowed: true, isDefault: true },
      { provider: "anthropic", model: "banned", title: "Not allowed here", allowed: false },
    ],
    acc_oai: [
      { provider: "openai", model: "gpt-a", title: "GPT A", allowed: true },
      { provider: "openai", model: "gpt-b", title: "GPT B", allowed: true, isDefault: true },
    ],
  };
  const session = {
    read: (k: "me" | "space" | "principals"): unknown =>
      k === "me"
        ? { id: "usr_me", name: "Jordan" }
        : k === "principals"
          ? [
              { id: "usr_me", name: "Jordan", kind: "person" },
              { id: "agt_mira", name: "Mira", kind: "agent" },
            ]
          : { id: "sp_1", kind: "team", name: "Demo" },
    subscribe: () => () => {},
  };
  const client: LiveClient = {
    session,
    call: (cap, input) => {
      calls.push({ cap, input });
      const i = input as { accountRef?: string; model?: string; provider?: string };
      if (cap === "threads.list") return Promise.resolve({ threads: [row] });
      if (cap === "threads.get") return Promise.resolve({ thread: row });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [], hasMore: false });
      if (cap === "engine.accounts.list") return Promise.resolve({ accounts });
      if (cap === "engine.models.list") return Promise.resolve({ models: lists[i.accountRef ?? "acc_work"] ?? [] });
      if (cap === "engine.set_model") {
        if (i.model) member.model = i.model;
        if (i.provider) member.provider = i.provider;
        if (i.accountRef) member.accountRef = i.accountRef;
        return Promise.resolve({ model: member.model, provider: member.provider });
      }
      return Promise.resolve({});
    },
  };
  return { client, calls };
}

async function open() {
  const f = fake();
  const opened: unknown[] = [];
  const clock = createTestClock(NOW);
  const data = createLiveProvider(f.client, maps, clock);
  const ctx: SurfaceCtx = {
    view: "room",
    id: "calls",
    theme: "light",
    data,
    now: clock.now,
    later: clock.later,
    onAction: () => {},
    onOpen: (x) => opened.push(x),
  };
  const room = createRoom(ctx, () => {});
  await room.ready;
  for (let k = 0; k < 4; k++) await settle();
  return { ...f, room, opened };
}

const labels = (tree: VNode): string[] =>
  findAll(findAll(tree, (v) => hasCls(v, "rm-comp"))[0] as VNode, (v) => v.tag === "button").map((b) =>
    String(b.attrs?.["aria-label"] ?? textOf(b)),
  );
const options = (tree: VNode): VNode[] =>
  findAll(findAll(tree, (v) => hasCls(v, "rm-pop"))[0] as VNode, (v) => v.tag === "button");
const sets = (calls: { cap: string; input: unknown }[]) =>
  calls.filter((c) => c.cap === "engine.set_model").map((c) => c.input);

test("the model button lists what the chat may use and marks the one in use; a pick is written at once", async () => {
  const { room, calls } = await open();
  assert.ok(labels(room.tree()).includes("Model"), labels(room.tree()).join(", "));
  await room.act("pop", { kind: "model" });
  assert.deepEqual(options(room.tree()).map(textOf), ["Opus", "Sonnet"]);
  assert.equal(options(room.tree())[0]?.attrs?.["aria-checked"], "true");
  await room.act("choose", { kind: "model", id: "sonnet" });
  assert.deepEqual(sets(calls), [
    { threadId: "th_1", agentId: "agt_mira", model: "sonnet", provider: "anthropic", accountRef: "acc_work" },
  ]);
  await room.act("pop", { kind: "model" });
  assert.equal(options(room.tree())[1]?.attrs?.["aria-checked"], "true");
});

test("another account of another maker gets that account's own model, and its list follows", async () => {
  const { room, calls } = await open();
  await room.act("pop", { kind: "account" });
  assert.deepEqual(options(room.tree()).map(textOf), ["Claude Work", "ChatGPT Everyone", "Connect another account"]);
  await room.act("choose", { kind: "account", id: "acc_oai" });
  assert.deepEqual(sets(calls), [
    { threadId: "th_1", agentId: "agt_mira", model: "gpt-b", provider: "openai", accountRef: "acc_oai" },
  ]);
  await room.act("pop", { kind: "model" });
  assert.deepEqual(options(room.tree()).map(textOf), ["GPT A", "GPT B"]);
});

test("Connect another account opens the AI accounts screen", async () => {
  const { room, opened } = await open();
  await room.act("pop", { kind: "account" });
  await room.act("ai");
  assert.deepEqual(opened, [{ kind: "sys", id: "ai" }]);
});
