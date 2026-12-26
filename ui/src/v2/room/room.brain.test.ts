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

function fake(before?: (runs: { model: string; accountRef: string; paying?: string }) => void): { client: LiveClient; calls: { cap: string; input: unknown }[] } {
  const calls: { cap: string; input: unknown }[] = [];
  const member = { agentId: "agt_mira", mode: "lead" };
  const runs: { model: string; accountRef: string; paying?: string } = { model: "opus", accountRef: "acc_work" };
  const row = { threadId: "th_1", kind: "chat", title: "Pricing page", agents: [member], members: [], createdAt: NOW - 3_600_000, lastMessageAt: NOW - 600_000, unread: 0, scopeType: "project", scopeId: "calls", listed: true, planMode: false };
  const accounts = [
    { ref: "acc_work", provider: "anthropic", driver: "claude_code", title: "Claude", name: "Work", kind: "subscription", mine: true, status: "ok" },
    { ref: "acc_oai", provider: "openai", driver: "openai", title: "ChatGPT", kind: "subscription", mine: false, status: "ok" },
    { ref: "acc_old", provider: "openai", title: "Old key", kind: "api_key", mine: true, status: "failed" },
    { ref: "acc_away", provider: "openai", title: "Not for chats", kind: "subscription", mine: true, status: "ok", usable: false },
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
  before?.(runs);
  const session = {
    read: (k: "me" | "space" | "principals"): unknown => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }] : { id: "sp_1", kind: "team", name: "Demo" }),
    subscribe: () => () => {},
  };
  const client: LiveClient = {
    session,
    call: (cap, input) => {
      calls.push({ cap, input });
      const i = input as { accountRef?: string; model?: string; provider?: string; agentId?: string };
      if (cap === "threads.list") return Promise.resolve({ threads: [row] });
      if (cap === "threads.get") return Promise.resolve({ thread: row });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [], hasMore: false });
      // the server says what can be used only when it is told where
      if (cap === "engine.accounts.list") return Promise.resolve({ accounts: (input as { place?: string }).place === "chat" ? accounts : accounts.map(({ usable: _usable, ...a }) => a) });
      if (cap === "engine.models.list" && i.accountRef && !lists[i.accountRef]) return Promise.reject(new Error("There is no such account."));
      if (cap === "engine.models.list") return Promise.resolve({ models: lists[i.accountRef ?? "acc_work"] ?? [], ...(i.agentId === member.agentId ? { picked: { model: runs.model, accountRef: runs.accountRef } } : {}) });
      if (cap === "engine.account.resolve") return Promise.resolve({ accountRef: runs.paying ?? runs.accountRef });
      if (cap === "engine.set_model") {
        if (i.model) runs.model = i.model;
        if (i.accountRef) runs.accountRef = i.accountRef;
        return Promise.resolve({ model: runs.model, provider: i.provider });
      }
      return Promise.resolve({});
    },
  };
  return { client, calls };
}

async function open(before?: Parameters<typeof fake>[0], shape?: (client: LiveClient) => void) {
  const f = fake(before);
  shape?.(f.client);
  const opened: unknown[] = [];
  const clock = createTestClock(NOW);
  const data = createLiveProvider(f.client, maps, clock);
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: (x) => opened.push(x) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  for (let k = 0; k < 4; k++) await settle();
  return { ...f, room, opened };
}

const labels = (tree: VNode): string[] => findAll(findAll(tree, (v) => hasCls(v, "rm-comp"))[0] as VNode, (v) => v.tag === "button").map((b) => String(b.attrs?.["aria-label"] ?? textOf(b)));
const menu = (tree: VNode): VNode => findAll(tree, (v) => hasCls(v, "rm-pop"))[0] as VNode;
const models = (tree: VNode): VNode[] => findAll(menu(tree), (v) => v.tag === "button" && v.data?.["pick"] !== undefined);
const accounts = (tree: VNode): VNode[] => findAll(menu(tree), (v) => hasCls(v, "ai-acc"));
const accountNames = (tree: VNode): string[] => accounts(tree).map((a) => textOf(findAll(a, (v) => hasCls(v, "ai-who"))[0] as VNode));
const button = (tree: VNode): VNode => findAll(tree, (v) => hasCls(v, "ai-btn"))[0] as VNode;
const sets = (calls: { cap: string; input: unknown }[]) => calls.filter((c) => c.cap === "engine.set_model").map((c) => c.input);

test("one button names the model; its menu holds the accounts, the one in use open on its models", async () => {
  const { room } = await open();
  assert.match(String(button(room.tree()).attrs?.["aria-label"]), /^Model: Opus, Claude Work/);
  assert.equal(labels(room.tree()).includes("AI account"), false, "there is no second button");
  await room.act("pop", { kind: "ai" });
  assert.deepEqual(accountNames(room.tree()), ["ClaudeWork", "ChatGPTEveryone", "Old keyYours"]);
  assert.deepEqual(models(room.tree()).map(textOf), ["Opus", "Sonnet"]);
  assert.equal(models(room.tree())[0]?.attrs?.["aria-checked"], "true");
  assert.match(textOf(menu(room.tree())), /Add an AI account/);
});

test("a model is picked in one press and written at once", async () => {
  const { room, calls } = await open();
  await room.act("pop", { kind: "ai" });
  await room.act("choose", { kind: "ai", id: "sonnet", account: "acc_work" });
  assert.deepEqual(sets(calls), [{ threadId: "th_1", agentId: "agt_mira", model: "sonnet", provider: "anthropic", accountRef: "acc_work" }]);
  assert.equal(menu(room.tree()), undefined, "the menu closes");
  assert.match(String(button(room.tree()).attrs?.["aria-label"]), /^Model: Sonnet/);
});

test("a model picked earlier is the one on the button and ticked", async () => {
  const { room } = await open((runs) => (runs.model = "sonnet"));
  assert.match(String(button(room.tree()).attrs?.["aria-label"]), /^Model: Sonnet/);
  await room.act("pop", { kind: "ai" });
  const on = models(room.tree()).filter((m) => m.attrs?.["aria-checked"] === "true");
  assert.deepEqual(on.map(textOf), ["Sonnet"]);
});

test("opening another account changes nothing; one press on its model picks both", async () => {
  const { room, calls } = await open();
  await room.act("pop", { kind: "ai" });
  await room.act("ai-open", { id: "acc_oai" });
  assert.deepEqual(models(room.tree()).map(textOf), ["GPT B", "GPT A"]);
  assert.deepEqual(sets(calls), []);
  await room.act("choose", { kind: "ai", id: "gpt-a", account: "acc_oai" });
  assert.deepEqual(sets(calls), [{ threadId: "th_1", agentId: "agt_mira", model: "gpt-a", provider: "openai", accountRef: "acc_oai" }]);
});

test("an account that stopped working says so and offers the way to fix it", async () => {
  const { room, opened } = await open();
  await room.act("pop", { kind: "ai" });
  const old = accounts(room.tree())[2] as VNode;
  assert.match(textOf(old), /Not working/);
  assert.equal(findAll(old, (v) => v.act === "ai-open").length, 0, "nothing to pick in it");
  const fix = findAll(old, (v) => v.tag === "button")[0] as VNode;
  assert.equal(textOf(fix), "Check it");
  await room.act(fix.act as string);
  assert.deepEqual(opened, [{ kind: "sys", id: "ai" }]);
});

const longChat = (client: LiveClient): void => {
  const call = client.call;
  const messages = Array.from({ length: 50 }, (_, i) => ({ messageId: "m" + i, threadId: "th_1", threadSeq: i + 1, kind: "user", author: { kind: "person", id: "usr_me" }, body: "line " + i, attachments: [], blocks: [], mentions: [], createdAt: NOW - 1000 + i }));
  client.call = (cap, input) => (cap === "chat.messages.list" ? Promise.resolve({ messages, hasMore: false }) : call(cap, input));
};

test("another company on a long chat says it only knows the last part; a short chat says nothing", async () => {
  const short = await open();
  await short.room.act("pop", { kind: "ai" });
  await short.room.act("ai-open", { id: "acc_oai" });
  assert.doesNotMatch(textOf(menu(short.room.tree())), /Knows only the last part/);
  const long = await open(undefined, longChat);
  await long.room.act("pop", { kind: "ai" });
  assert.doesNotMatch(textOf(menu(long.room.tree())), /Knows only the last part/, "the same company loses nothing");
  await long.room.act("ai-open", { id: "acc_oai" });
  assert.match(textOf(menu(long.room.tree())), /Knows only the last part of this chat/);
});

test("Add an AI account opens the AI accounts screen", async () => {
  const { room, opened } = await open();
  await room.act("pop", { kind: "ai" });
  await room.act("ai");
  assert.deepEqual(opened, [{ kind: "sys", id: "ai" }]);
});

test("an agent on an account this person does not have still has its button, on their own first account", async () => {
  const { room } = await open((runs) => ((runs.accountRef = "acc_of_a_teammate"), (runs.model = "their-model")));
  await room.act("pop", { kind: "ai" });
  assert.deepEqual(models(room.tree()).map(textOf), ["Sonnet", "Opus"]);
});

test("the account open is the one that would pay, not the one saved for the chat or first in the list", async () => {
  const { room, calls } = await open((runs) => (runs.paying = "acc_oai"));
  await room.act("pop", { kind: "ai" });
  assert.deepEqual(models(room.tree()).map(textOf), ["GPT B", "GPT A"]);
  // asking is only a question: nothing is charged and nothing waits for a yes
  assert.deepEqual(calls.find((c) => c.cap === "engine.account.resolve")?.input, { threadId: "th_1", agentId: "agt_mira", dry: true });
});
