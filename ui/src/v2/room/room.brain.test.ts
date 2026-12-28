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

function fake(before?: (runs: { model: string; accountRef: string; paying?: string; effort?: string }) => void): { client: LiveClient; calls: { cap: string; input: unknown }[] } {
  const calls: { cap: string; input: unknown }[] = [];
  const member: { agentId: string; mode: string; effort?: string } = { agentId: "agt_mira", mode: "lead" };
  const runs: { model: string; accountRef: string; paying?: string; effort?: string } = { model: "opus", accountRef: "acc_work" };
  const row = { threadId: "th_1", kind: "chat", title: "Pricing page", agents: [member], members: [], createdAt: NOW - 3_600_000, lastMessageAt: NOW - 600_000, unread: 0, scopeType: "project", scopeId: "calls", listed: true, planMode: false };
  const accounts = [
    { ref: "acc_work", provider: "anthropic", driver: "claude_code", title: "Claude", name: "Work", kind: "subscription", mine: true, status: "ok" },
    { ref: "acc_oai", provider: "openai", driver: "openai", title: "ChatGPT", kind: "subscription", mine: false, status: "ok" },
    { ref: "acc_old", provider: "openai", providerId: "prv_old", title: "Old key", kind: "api_key", mine: true, status: "failed" },
    { ref: "acc_away", provider: "openai", title: "Not for chats", kind: "subscription", mine: true, status: "ok", usable: false },
  ];
  const lists: Record<string, unknown[]> = {
    acc_work: [
      { provider: "anthropic", model: "opus", title: "Opus", allowed: true, efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "high" },
      { provider: "anthropic", model: "sonnet", title: "Sonnet", allowed: true, isDefault: true },
      { provider: "anthropic", model: "banned", title: "Not allowed here", allowed: false },
    ],
    acc_oai: [
      { provider: "openai", model: "gpt-a", title: "GPT A", allowed: true },
      { provider: "openai", model: "gpt-b", title: "GPT B", allowed: true, isDefault: true },
    ],
  };
  before?.(runs);
  if (runs.effort) member.effort = runs.effort;
  const session = {
    read: (k: "me" | "space" | "principals"): unknown => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }] : { id: "sp_1", kind: "team", name: "Demo" }),
    subscribe: () => () => {},
  };
  const client: LiveClient = {
    session,
    call: (cap, input) => {
      calls.push({ cap, input });
      const i = input as { accountRef?: string; model?: string; provider?: string; agentId?: string; effort?: string };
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
        if (i.effort) {
          runs.effort = i.effort;
          member.effort = i.effort;
        }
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

test("with no pick and no default from the account, the button names the model that last answered, never a guess", async () => {
  const { room } = await open(undefined, (client) => {
    const call = client.call;
    client.call = async (cap, input) => {
      const out = await call(cap, input);
      if (cap !== "engine.models.list") return out;
      const o = out as { models: { model: string }[]; picked?: unknown };
      return { ...o, models: o.models.map(({ isDefault: _guess, ...m }: { model: string; isDefault?: boolean }) => m), ...(o.picked ? { picked: { ran: "sonnet" } } : {}) };
    };
  });
  assert.match(String(button(room.tree()).attrs?.["aria-label"]), /^Model: Sonnet, Claude Work/);
});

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
  await room.act(fix.act as string, (fix.data ?? {}) as Record<string, string>);
  assert.deepEqual(opened, [{ kind: "settings", id: "ai", at: "prv_old" }]);
});

const longChat = (client: LiveClient): void => {
  const call = client.call;
  const messages = Array.from({ length: 50 }, (_, i) => ({ messageId: "m" + i, threadId: "th_1", threadSeq: i + 1, kind: "user", author: { kind: "person", id: "usr_me" }, body: "line " + i, attachments: [], blocks: [], mentions: [], createdAt: NOW - 1000 + i }));
  client.call = (cap, input) => (cap === "chat.messages.list" ? Promise.resolve({ messages, hasMore: false }) : call(cap, input));
};

test("another company on a long chat is offered like any other: it gets the chat's page, so nothing warns that it knows less", async () => {
  const { room } = await open(undefined, longChat);
  await room.act("pop", { kind: "ai" });
  await room.act("ai-open", { id: "acc_oai" });
  const under = accounts(room.tree()).map((v) => textOf(v as VNode)).join(" ");
  assert.notEqual(under, "");
  assert.doesNotMatch(textOf(menu(room.tree())), /knows only|last part/i);
});

test("Add an AI account opens the AI accounts screen", async () => {
  const { room, opened } = await open();
  await room.act("pop", { kind: "ai" });
  await room.act("ai");
  assert.deepEqual(opened, [{ kind: "settings", id: "ai" }]);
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

/** A project nobody leads: who is in its chat, and which of them is this person's own Assistant. */
const unled = (agents: string[], used: unknown[], o: { theirs?: string; kind?: string; mode?: string } = {}) => (client: LiveClient): void => {
  const call = client.call;
  client.call = async (cap, input) => {
    if (cap === "agents.list") return { agents: [{ agentId: "agt_own", name: "Assistant", kind: "assistant", chief: true }] };
    // somebody else's own Assistant: the server says it is not there
    if (cap === "agents.get" && o.theirs !== undefined && (input as { agentId: string }).agentId === o.theirs) throw Object.assign(new Error("There is no such agent."), { code: "validation.not_found" });
    if (cap === "engine.usage.get") {
      used.push(input);
      return { session: { pct: 42 } };
    }
    const got = (await call(cap, input)) as { thread?: object; threads?: object[] };
    const here = <T extends object>(t: T) => ({ ...t, projectId: "prj_1", kind: o.kind ?? "channel", agents: agents.map((agentId) => ({ agentId, mode: agentId === o.theirs ? (o.mode ?? "listen") : "listen" })) });
    return got.thread ? { ...got, thread: here(got.thread) } : got.threads ? { ...got, threads: got.threads.map(here) } : got;
  };
};

test("nobody leads: the menu is about your own Assistant, who answers you, and a pick is written for it", async () => {
  const used: { agentId?: string }[] = [];
  const { room, calls } = await open(undefined, unled(["agt_mira", "agt_own"], used));
  await room.act("pop", { kind: "ai" });
  assert.ok(used.length > 0, "how much is used is asked");
  assert.deepEqual([...new Set(used.map((u) => u.agentId))], ["agt_own"]);
  await room.act("choose", { kind: "ai", id: "sonnet", account: "acc_work" });
  assert.deepEqual(sets(calls).map((c) => (c as { agentId: string }).agentId), ["agt_own"]);
});

test("one agent alone in a chat of the project answers there, so the menu is about it", async () => {
  const used: { agentId?: string }[] = [];
  const { room } = await open(undefined, unled(["agt_mira"], used, { kind: "chat" }));
  await room.act("pop", { kind: "ai" });
  assert.deepEqual([...new Set(used.map((u) => u.agentId))], ["agt_mira"]);
});

test("nobody leads and your Assistant is not in the chat yet: no menu that shows another agent's AI", async () => {
  const { room } = await open(undefined, unled(["agt_mira", "agt_otto"], []));
  assert.equal(button(room.tree()), undefined);
});

test("nobody leads: your first message brings your Assistant in, and the menu comes with it", async () => {
  const here = ["agt_mira", "agt_otto"];
  const { room } = await open(undefined, (client) => {
    unled(here, [])(client);
    const call = client.call;
    client.call = (cap, input) => {
      if (cap !== "chat.post") return call(cap, input);
      here.push("agt_own");
      return Promise.resolve({ message: { messageId: "m1" } });
    };
  });
  assert.equal(button(room.tree()), undefined);
  room.state.draft = "Hello";
  await room.act("send");
  for (let k = 0; k < 8; k++) await settle();
  assert.match(String(button(room.tree())?.attrs?.["aria-label"]), /^Model: Sonnet/);
});

test("one agent alone that only listens in the project's main chat does not answer there: no menu about it", async () => {
  const { room } = await open(undefined, unled(["agt_mira"], []));
  assert.equal(button(room.tree()), undefined);
});

/** Another person's own Assistant sits in the chat; this person's own comes in with their first message, as on the server. */
for (const [says, o] of [["listens", {}], ["leads, in an old project", { mode: "lead" }], ["is alone in a chat", { kind: "chat" }]] as const)
  test(`two people: a colleague's own Assistant that ${says} is never in your menu, and your pick never reaches it`, async () => {
    const here = ["agt_theirs"];
    const { room, calls } = await open(undefined, (client) => {
      unled(here, [], { theirs: "agt_theirs", ...o })(client);
      const call = client.call;
      client.call = (cap, input) => {
        if (cap !== "chat.post") return call(cap, input);
        here.push("agt_own");
        return Promise.resolve({ message: { messageId: "m1" } });
      };
    });
    assert.equal(button(room.tree()), undefined, "nothing to choose before your Assistant is here");
    room.state.draft = "Hello";
    await room.act("send");
    for (let k = 0; k < 8; k++) await settle();
    await room.act("pop", { kind: "ai" });
    await room.act("choose", { kind: "ai", id: "sonnet", account: "acc_work" });
    assert.deepEqual(sets(calls).map((c) => (c as { agentId: string }).agentId), ["agt_own"]);
  });

test("the menu was about the one agent there, then your Assistant came in and answers: after your message the menu is about it", async () => {
  const here = ["agt_mira"];
  const o = { kind: "chat" };
  const { room, calls } = await open(undefined, (client) => {
    unled(here, [], o)(client);
    const call = client.call;
    client.call = (cap, input) => {
      if (cap !== "chat.post") return call(cap, input);
      here.push("agt_own");
      return Promise.resolve({ message: { messageId: "m1" } });
    };
  });
  assert.ok(button(room.tree()), "it opens about the one agent");
  room.state.draft = "Hello";
  await room.act("send");
  for (let k = 0; k < 8; k++) await settle();
  await room.act("choose", { kind: "ai", id: "sonnet", account: "acc_work" });
  assert.deepEqual(sets(calls).map((c) => (c as { agentId: string }).agentId), ["agt_own"]);
});

test("the way to add an AI account closes the menu behind it", async () => {
  const { room, opened } = await open();
  await room.act("pop", { kind: "ai" });
  await room.act("ai", {});
  assert.deepEqual(opened, [{ kind: "settings", id: "ai" }]);
  assert.equal(menu(room.tree()), undefined, "the menu does not stay open over the page that opened");
});

const effortButtons = (tree: VNode): VNode[] => findAll(menu(tree), (v) => v.act === "choose-effort");

test("how hard it thinks is offered where the model knows it, only levels the engine runs, its default ticked", async () => {
  const { room } = await open();
  await room.act("pop", { kind: "ai" });
  const levels = effortButtons(room.tree());
  assert.deepEqual(levels.map(textOf), ["Low", "Medium", "High", "Max"]);
  assert.equal(levels.find((v) => textOf(v) === "High")?.attrs?.["aria-checked"], "true");
});

test("an effort picked is written for this chat, read back after a restart, and shown on the button", async () => {
  const { room, calls } = await open();
  await room.act("pop", { kind: "ai" });
  await room.act("choose-effort", { effort: "low" });
  assert.deepEqual(sets(calls), [{ threadId: "th_1", agentId: "agt_mira", model: "opus", provider: "anthropic", accountRef: "acc_work", effort: "low" }]);
  assert.equal(room.state.effort, "low");
  assert.match(String(button(room.tree()).attrs?.["aria-label"]), /Low/);
  assert.equal(effortButtons(room.tree()).find((v) => textOf(v) === "Low")?.attrs?.["aria-checked"], "true");
  const restarted = await open((runs) => (runs.effort = "max"));
  assert.match(String(button(restarted.room.tree()).attrs?.["aria-label"]), /Max/);
  await restarted.room.act("pop", { kind: "ai" });
  assert.equal(effortButtons(restarted.room.tree()).find((v) => textOf(v) === "Max")?.attrs?.["aria-checked"], "true");
});

test("a model that does not know effort shows none, and an account at its limit says so before a message is sent", async () => {
  const resetsAt = NOW + 2 * 3_600_000;
  let usageAsked = 0;
  const { room } = await open(undefined, (client) => {
    const call = client.call;
    client.call = (cap, input) => {
      if (cap !== "engine.usage.get") return call(cap, input);
      usageAsked++;
      return Promise.resolve({ session: { pct: 100, resetsAt } });
    };
  });
  assert.ok(usageAsked > 0, "how much is used is read when the chat opens");
  assert.match(String(button(room.tree()).attrs?.["aria-label"]), /Claude Work.*full until /);
  assert.match(textOf(button(room.tree())), /Full until /);
  await room.act("pop", { kind: "ai" });
  assert.match(textOf(accounts(room.tree())[0] as VNode), /Full until /);
  await room.act("choose", { kind: "ai", id: "sonnet", account: "acc_work" });
  await room.act("pop", { kind: "ai" });
  assert.equal(effortButtons(room.tree()).length, 0);
});
