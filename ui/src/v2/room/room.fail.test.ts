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

const base = { author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", blocks: [], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
const fail = (n: number, data: Record<string, unknown> = {}) => ({ ...base, messageId: "f" + n, threadSeq: n, blocks: [{ type: "turn_status", v: 1, id: "b" + n, traceId: "t", state: "failed", data: { state: "failed", turnId: "tr_" + n, code: "engine.cli_error", message: "The engine stopped before it replied.", retryable: true, ...data } }] });
const person = (n: number) => ({ ...base, messageId: "p" + n, threadSeq: n, author: { kind: "person", id: "usr_me" }, kind: "text", body: "Are you there?" });
const answer = (n: number) => ({ ...base, messageId: "a" + n, threadSeq: n, body: "Here is the file." });

async function failed(data: Record<string, unknown>, after: string = "") {
  const msg = { ...base, messageId: "m2", threadSeq: 1, blocks: [{ type: "turn_status", v: 1, id: "b1", traceId: "t", state: "failed", data: { state: "failed", turnId: "tr_1", ...data } }] };
  return chat([msg, ...(after ? [{ ...msg, messageId: "m3", threadSeq: 2, body: after, blocks: [] }] : [])]);
}

async function chat(messages: unknown[], writing: boolean = false, onRetry?: () => void) {
  const sent: unknown[] = [];
  const opened: SurfaceTarget[] = [];
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages, hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: writing ? [{ turnId: "tr_9", agentId: "agt_a" }] : [] });
      if (cap === "engine.turn.retry") return (sent.push(input), onRetry?.(), Promise.resolve({}));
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
  const cards = (): string[] => (q(room, "failc") as VNode[]).map(textOf);
  return { sent, opened, press, buttons, cards, clock };
}

test("a refused AI sign-in offers the AI accounts and Try again", async () => {
  const c = await failed({ code: "provider.auth_failed", message: "Your AI account needs you to sign in again.", retryable: false });
  assert.deepEqual(c.buttons(), ["AI accounts", "Try again"]);
  await c.press("ai");
  assert.deepEqual(c.opened, [{ kind: "settings", id: "ai" }]);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_1" }]);
});

test("a refused key names its account and opens that account in Settings, AI accounts", async () => {
  const c = await failed({
    code: "provider.auth_failed",
    message: "Your AI account needs you to sign in again.",
    account: "Claude_Anthropic",
    accountKind: "api_key",
    accountName: "Claude Work key",
    providerId: "prv_key1",
    retryable: false,
  });
  assert.ok(c.cards()[0]!.includes("The key of Claude Work key was refused."));
  assert.deepEqual(c.buttons(), ["Replace the key", "Try again"]);
  await c.press("ai");
  assert.deepEqual(c.opened, [{ kind: "settings", id: "ai", at: "prv_key1" }]);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_1" }]);
});

test("an expired sign-in names its account and opens that account in Settings, AI accounts", async () => {
  const c = await failed({
    code: "engine.signin_missing",
    message: "Your sign-in has expired.",
    account: "Claude_Pro",
    accountKind: "subscription",
    accountName: "Claude Pro",
    providerId: "prv_sub1",
    retryable: false,
  });
  assert.ok(c.cards()[0]!.includes("The sign-in of Claude Pro expired."));
  assert.deepEqual(c.buttons(), ["Sign in again", "Try again"]);
  await c.press("ai");
  assert.deepEqual(c.opened, [{ kind: "settings", id: "ai", at: "prv_sub1" }]);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_1" }]);
});

test("after the account is repaired, Try again shows the new reply at once without a reload", async () => {
  const messages: unknown[] = [
    person(0),
    fail(1, {
      code: "provider.auth_failed",
      account: "Claude_Anthropic",
      accountKind: "api_key",
      accountName: "Claude Work key",
      providerId: "prv_key1",
      retryable: false,
    }),
  ];
  const c = await chat(messages, false, () => messages.push(answer(2)));
  assert.deepEqual(c.buttons(), ["Replace the key", "Try again"]);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_1" }]);
  assert.deepEqual(c.cards(), []);
});

test("a failure that has nothing to do with the AI account offers only what it can do", async () => {
  const c = await failed({ code: "engine.cli_error", message: "The engine stopped before it replied.", retryable: true });
  assert.deepEqual(c.buttons(), ["Try again"]);
});

test("once the agent has answered later, after the person wrote again, the old failure no longer offers Try again", async () => {
  const c = await chat([fail(1, { code: "engine.no_account", message: "Connect your AI to get replies.", retryable: false }), person(2), answer(3)]);
  assert.deepEqual(c.buttons(), ["AI accounts"]);
});

test("tries of one message that failed one after the other are one card, and it retries the newest", async () => {
  const c = await chat([person(0), fail(1), fail(2), fail(3)]);
  assert.equal(c.cards().length, 1);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_3" }]);
});

test("a try that was answered leaves no card", async () => {
  const c = await chat([person(0), fail(1), answer(2)]);
  assert.deepEqual(c.cards(), []);
});

test("a failure the person talked past stays, and a retry of it that fails again replaces it", async () => {
  assert.equal((await chat([fail(1), person(2), fail(3)])).cards().length, 2);
  assert.equal((await chat([fail(1), person(2), fail(3, { retryOf: "tr_1" })])).cards().length, 1);
});

test("pressing Try again turns the card into Trying again", async () => {
  const c = await chat([person(0), fail(1)]);
  await c.press("retry");
  assert.deepEqual(c.cards(), ["Trying again"]);
});

test("after a reload, a card whose agent is writing again says Trying again", async () => {
  const c = await chat([person(0), fail(1)], true);
  assert.deepEqual(c.cards(), ["Trying again"]);
});

test("a press that starts nothing gives Try again back, so the card never stays on Trying again", async () => {
  const c = await chat([person(0), fail(1)]);
  await c.press("retry");
  c.clock.advance(20_000);
  await settle();
  assert.deepEqual(c.buttons(), ["Try again"]);
});

test("a bare engine stop sends nobody to Details, which the new chat does not have", async () => {
  const c = await chat([person(0), fail(1, { message: "x" })]);
  assert.equal(c.cards()[0]!.includes("Details"), false);
});

test("an AI account that is missing is said once, under the newest reply that could not start", async () => {
  const none = { code: "engine.no_account", message: "There is no AI account for this chat.", retryable: true };
  const c = await chat([person(1), fail(2, none), person(3), fail(4, none), person(5), fail(6, none)]);
  assert.equal(c.cards().length, 1);
  await c.press("retry");
  assert.deepEqual(c.sent, [{ turnId: "tr_6" }]);
});

test("another agent without an account, or another fault, keeps its own card", async () => {
  const none = { code: "engine.no_account", message: "There is no AI account for this chat." };
  const other = { ...fail(4, none), author: { kind: "agent", id: "agt_b" } };
  const c = await chat([person(1), fail(2, none), person(3), other, person(5), fail(6)]);
  assert.equal(c.cards().length, 3);
});
