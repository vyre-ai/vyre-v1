// Nothing an agent posts vanishes: a block the chat has no drawing for is one quiet line, and the question that turns tools on has its button.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps, messagesOf } from "./live.ts";
import { createRoom } from "./room.ts";
import { q, settle } from "./test-boot.ts";
import { UNKNOWN, knows, unseenLine } from "./unseen.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const NOW = 1797498000000;
type Row = Parameters<typeof messagesOf>[0];
const row = (over: Record<string, unknown>): Row => ({ messageId: "m", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: 1, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [], ...over }) as unknown as Row;
const block = (type: string, data: unknown, id = "b") => ({ type, v: 1, id, traceId: "t", data });
const lines = (r: Row): string[] => messagesOf(r).flatMap((m) => (m.k === "line" ? [m.text] : []));

test("every block the product can post has words in the chat", () => {
  const reg = JSON.parse(readFileSync(new URL("../../../../generated/registry.json", import.meta.url), "utf8")) as { blocks: { type: string }[] };
  assert.deepEqual(reg.blocks.map((b) => b.type).filter((t) => !knows(t)), []);
  assert.ok(knows("vault_request"), "the missing key is not in the registry, and still has words");
});

test("a block with no drawing is one quiet line, also one nobody has heard of", () => {
  assert.deepEqual(lines(row({ blocks: [block("vault_request", { name: "Stripe" })] })), ["Needs a key: Stripe"]);
  assert.deepEqual(lines(row({ body: "Look", blocks: [block("hologram", { x: 1 })] })), [UNKNOWN]);
  assert.deepEqual(lines(row({ blocks: [block("constructor", {})] })), [UNKNOWN]);
});

test("the steps of an agent's work and the marks about a message add no line, and are no unknown thing", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const steps = [block("tool_call", { id: "c1", name: "records_query" }, "b1"), block("tool_result", { id: "c1", ok: true }, "b2"), block("tool_steps", { calls: 40 }, "b3")];
  const marks = ["refs", "on_behalf", "relay", "agent_dm"].map((k) => block(k, {}, k));
  const said = messagesOf(row({ body: "Three deals are open.", blocks: [...steps, ...marks] }));
  assert.deepEqual(said.map((m) => m.k === "line" ? m.text : m.k), messagesOf(row({ body: "Three deals are open." })).map((m) => m.k));
  assert.equal(warn.mock.callCount(), 0);
});

test("work in the person's Chrome, and a send held there, are said in words", () => {
  assert.deepEqual(lines(row({ blocks: [block("chrome_step", { site: "mail.example.com" })] })), ["Used your Chrome on mail.example.com"]);
  assert.deepEqual(lines(row({ blocks: [block("chrome_held", { summary: "Send the offer to Anna", state: "waiting" })] })), ["Asked for your OK in Chrome: Send the offer to Anna"]);
});

test("a block nobody has heard of is logged once by its type, never with what is in it", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  unseenLine(block("teleport", { key: "sk_secret" }));
  unseenLine(block("teleport", { key: "sk_secret" }));
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0]?.arguments[0]), /teleport/);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls[0]?.arguments), /sk_secret/);
});

test("a field that is missing leaves no hole, and a long one is cut", () => {
  assert.equal(unseenLine(block("table", {})), "A table");
  assert.equal(unseenLine(block("table", { title: "x".repeat(500) }))?.length, 160);
});

test("what is said already is not said twice", () => {
  const two = [block("terminal", { hostTitle: "the server" }, "b1"), block("terminal", { hostTitle: "the server" }, "b2")];
  assert.deepEqual(lines(row({ blocks: two })), ["Ran commands on the server"]);
  assert.deepEqual(lines(row({ kind: "system", body: "Anna saved a note", blocks: [block("note_offer", { title: "x" })] })), []);
  assert.deepEqual(lines(row({ body: "Goal drafted", blocks: [block("goal", { kind: "draft", goalId: "g" })] })), []);
  assert.deepEqual(lines(row({ blocks: [block("goal", { kind: "draft", title: "Ten calls" })] })), ["Goal: Ten calls"], "a goal with no words around it is still said");
  assert.deepEqual(lines(row({ body: "Hi", blocks: [block("from_thread", {})] })), []);
  assert.deepEqual(lines(row({ body: "Started a helper: Job  one", blocks: [block("helper", { title: "Job one" })] })), ["Started a helper: Job one"], "the message and its card say it once");
  assert.deepEqual(lines(row({ body: "On it.", blocks: [block("helper", { title: "Job one" })] })), ["Started a helper: Job one"], "other words do not hide it");
});

async function tools(over: { mine?: boolean; readable?: boolean; assigned?: string; summary?: string } = {}) {
  const { mine = true, readable = true } = over;
  const calls: { cap: string; input: unknown }[] = [];
  let state = "open";
  const can = { read: readable };
  const listeners: (() => void)[] = [];
  const change = (to: string): void => { state = to; queueMicrotask(() => listeners.forEach((l) => l())); };
  const thread = { threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW, lastMessageAt: NOW, listed: true };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_a", name: "Mira", kind: "agent" }] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      calls.push({ cap, input });
      if (cap === "threads.list") return Promise.resolve({ threads: [thread] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [row({ messageId: "m1", createdAt: NOW, blocks: [block("turn_status", { state: "turn_on", taskId: "tk_on" })] })], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "tasks.get" && !can.read) return Promise.reject(new Error("no answer"));
      if (cap === "tasks.get") return mine ? Promise.resolve({ task: { id: "tk_on", state, title: "Turn on Mira's tools?", assigned: { kind: "person", id: over.assigned ?? "usr_me" }, summary: over.summary ?? "Mira could not send mail.\nPressing Done turns them on.", blocks: [] } }) : Promise.reject(Object.assign(new Error("Not found"), { code: "tasks.not_found" }));
      if (cap === "tasks.transition" && state !== "open") return Promise.reject(new Error("A Canceled task can only be reopened."));
      if (cap === "tasks.transition") { change("done"); return Promise.resolve({}); }
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  return { room, calls, change, can, quietly: (to: string) => void (state = to) };
}

const turnOn = (card: VNode): VNode => findAll(card, (v) => v.tag === "button" && textOf(v) === "Turn on")[0]!;

test("tools an agent has off are turned on from the chat, and the card goes", async () => {
  const { room, calls } = await tools();
  const card = q(room, "askc")[0] as VNode;
  assert.match(textOf(card), /Turn on Mira's tools\?.*Mira could not send mail\./s);
  assert.doesNotMatch(textOf(card), /Pressing Done/);
  const buttons = findAll(card, (v) => v.tag === "button" && v.attrs?.["hidden"] === undefined);
  assert.deepEqual(buttons.map(textOf), ["", "Turn on"], "the cross that sets it aside on top, and the one answer");
  await room.act("answer", turnOn(card).data as Record<string, string>);
  await settle();
  assert.deepEqual(calls.find((c) => c.cap === "tasks.transition")?.input, { taskId: "tk_on", to: "done" });
  assert.equal(calls.some((c) => c.cap === "tasks.act"), false);
  assert.equal(q(room, "askc").length, 0);
  assert.match(textOf(room.tree()), /Tools turned on/, "the result stays as one line");
});

test("the tools question closes when it is answered on another screen, and is not shown to somebody else", async () => {
  const mine = await tools();
  assert.equal(q(mine.room, "askc").length, 1);
  mine.change("canceled");
  await settle();
  assert.equal(q(mine.room, "askc").length, 0);
  assert.match(textOf(mine.room.tree()), /Tools left off/);
  const theirs = (await tools({ mine: false })).room;
  assert.equal(q(theirs, "askc").length, 0);
  assert.doesNotMatch(textOf(theirs.tree()), /Tools (turned on|left off)/);
});

test("tools are never turned on before the person could read which agent and why", async () => {
  const { room, calls, can } = await tools({ readable: false });
  const press = async (): Promise<void> => {
    const yes = turnOn(q(room, "askc")[0] as VNode);
    await room.act("answer", yes.data as Record<string, string>);
    await settle();
  };
  const sent = (): boolean => calls.some((c) => c.cap === "tasks.transition");
  await press();
  assert.equal(sent(), false, "it can still not be read: nothing is sent");
  assert.match(textOf(room.tree()), /could not be read/);
  can.read = true;
  await press();
  assert.equal(sent(), false, "now it is shown, and waits to be read");
  assert.match(textOf(q(room, "askc")[0] as VNode), /Mira could not send mail/);
  can.read = false;
  await press();
  assert.equal(sent(), false, "it may have changed since it was drawn");
  can.read = true;
  await press();
  assert.equal(sent(), true);
});

test("a colleague who may read the question still sees no card, no name in it and no result", async () => {
  const { room, change } = await tools({ assigned: "usr_owner" });
  const seen = (): string => textOf(room.tree());
  assert.equal(q(room, "askc").length, 0);
  assert.doesNotMatch(seen(), /could not send mail/);
  change("done");
  await settle();
  assert.equal(q(room, "askc").length, 0);
  assert.doesNotMatch(seen(), /Tools (turned on|left off)/);
});

test("a colleague whose first read failed is not told the result later", async () => {
  const { room, change, can } = await tools({ assigned: "usr_owner", readable: false });
  can.read = true;
  change("done");
  await settle();
  assert.equal(q(room, "askc").length, 0);
  assert.doesNotMatch(textOf(room.tree()), /Tools (turned on|left off)/);
});

test("every agent a yes turns on is on the card, whatever its name is", async () => {
  const { room } = await tools({ summary: "Pressing Done: read records.\nInes: read files.\nPressing Done turns them on. Until then they stay off." });
  const card = textOf(q(room, "askc")[0] as VNode);
  assert.match(card, /Pressing Done: read records\..*Ines: read files\./s);
  assert.doesNotMatch(card, /turns them on/);
});

test("a press that comes after an answer given elsewhere shows that answer and no refusal", async () => {
  const { room, quietly } = await tools();
  const yes = turnOn(q(room, "askc")[0] as VNode);
  quietly("canceled");
  await room.act("answer", yes.data as Record<string, string>);
  await settle();
  assert.equal(q(room, "askc").length, 0);
  assert.match(textOf(room.tree()), /Tools left off/);
  assert.doesNotMatch(textOf(room.tree()), /can only be reopened/);
});

test("a browser step says one plain thing, and its live line keeps the picture to draw", () => {
  const live = messagesOf(row({ blocks: [block("browser_screenshot", { caption: "Opened httpbin.org/forms/post", fileId: "fil_a", agentId: "agt_a", live: true })] }));
  const line = live.find((m) => m.k === "line");
  assert.equal(line?.k === "line" ? line.text : "", "Opened httpbin.org/forms/post");
  assert.deepEqual(line?.k === "line" ? line.shot : null, { fileId: "fil_a" });
  assert.deepEqual(lines(row({ blocks: [block("browser_screenshot", {})] })), ["Took a picture of the browser"]);
});
