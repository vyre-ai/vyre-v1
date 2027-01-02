// A request for a yes says in the chat what was answered: allowed, denied, or closed with no answer. The server says which, never the message, and nobody reads the answer to a request they may not see.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps as phoneMaps } from "../phone/live.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
type Block = { type: string; data: unknown };
const card = (id = "tk_1", title = "Create an agent"): Block => ({ type: "link_card", data: { icon: "approval", lead: "Approval", title, target: { type: "task", id } } });
const parked: Block = { type: "turn_status", data: { state: "waiting", taskId: "tk_1" } };
const held = (cap: string, input: object, wants?: string): Block => ({ type: "approval", data: { cap, act: "x", input, ...(wants ? { wants } : {}) } });

interface World { state: string; history: string[]; kind?: string; from?: string; mine?: boolean; historyFails?: boolean; blocks?: Block[]; asks?: Block }
function world(o: Partial<World> = {}) {
  const w: World = { state: "awaiting_approval", history: ["created"], ...o };
  const listeners: (() => void)[] = [];
  const calls: string[] = [];
  const message = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", blocks: (w.blocks ?? [card()]).map((b, i) => ({ v: 1, id: `b${i}`, traceId: "t", ...b })), createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap) => {
      calls.push(cap);
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [message], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap.startsWith("tasks.") && w.mine === false) return Promise.reject(Object.assign(new Error("Not found"), { code: "tasks.not_found" }));
      if (cap === "tasks.get") return Promise.resolve({ task: { id: "tk_1", kind: w.kind ?? "approve", source: { kind: w.from ?? "gate", id: "hld_1" }, state: w.state, title: "Approve: Create an agent", blocks: [w.asks ?? held("agents.create", {}, "create an agent")], actions: [] } });
      if (cap === "tasks.history") return w.historyFails ? Promise.reject(new Error("no answer")) : Promise.resolve({ entries: w.history.map((type, i) => ({ at: NOW - i, type, by: "usr_me" })) });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const change = async (to: Partial<World>): Promise<void> => {
    Object.assign(w, to);
    listeners.forEach((l) => l());
    await settle();
  };
  return { client, change, calls };
}
async function open(o: Partial<World> = {}) {
  const { client, change, calls } = world(o);
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  return { change, calls, lines: () => q(room, "ref").map(textOf) };
}
const ALLOWED = { state: "done", history: ["approved", "completed", "transitioned:done", "created"] };
const DENIED = { state: "canceled", history: ["rejected", "transitioned:canceled", "created"] };

test("while it waits it is a request, not a link; then the same line says allowed or denied", async () => {
  const yes = await open();
  assert.deepEqual(yes.lines(), ["Asked for an OK: Create an agent"]);
  await yes.change(ALLOWED);
  assert.deepEqual(yes.lines(), ["Allowed: Create an agent"]);
  const no = await open();
  await no.change(DENIED);
  assert.deepEqual(no.lines(), ["Denied: Create an agent"]);
});

test("a chat opened later still says what was answered", async () => {
  assert.deepEqual((await open(ALLOWED)).lines(), ["Allowed: Create an agent"]);
  assert.deepEqual((await open(DENIED)).lines(), ["Denied: Create an agent"]);
});

test("a request that ran out or was called off is never said to be denied", async () => {
  assert.deepEqual((await open({ state: "canceled", history: ["withdrawn", "created"] })).lines(), ["Closed without an answer: Create an agent"]);
});

test("when the record cannot be read, the answer is not guessed", async () => {
  assert.deepEqual((await open({ ...ALLOWED, historyFails: true })).lines(), ["Asked for an OK: Create an agent"]);
});

test("somebody who may not see the request is not told the answer", async () => {
  assert.deepEqual((await open({ ...DENIED, mine: false })).lines(), ["Asked for an OK: Create an agent"]);
});

test("the answer names what the server held, not what the message calls it", async () => {
  assert.deepEqual((await open({ ...ALLOWED, blocks: [card("tk_1", "Buy coffee")] })).lines(), ["Allowed: Create an agent"]);
  const mail = held("mail.send", { to: [{ address: "dana@example.test" }], subject: "Fee", text: "Hi" });
  assert.deepEqual((await open({ ...ALLOWED, asks: mail })).lines(), ["Allowed: Email dana@example.test, \"Fee\""]);
});

test("work that is no request for a yes gets no answer", async () => {
  assert.deepEqual((await open({ ...ALLOWED, kind: "work" })).lines(), ["Asked for an OK: Create an agent"]);
});

test("a request the server did not hold itself never reads as allowed, also when somebody said yes to it", async () => {
  assert.deepEqual((await open({ ...ALLOWED, from: "manual" })).lines(), ["Asked for an OK: Create an agent"]);
});

test("a request with its card and its line is said once", async () => {
  assert.deepEqual((await open({ ...ALLOWED, blocks: [parked, card()] })).lines(), ["Allowed: Create an agent"]);
  assert.deepEqual((await open({ ...ALLOWED, blocks: [parked] })).lines(), ["Allowed: Create an agent"], "a request with no line of its own gets one");
});

test("two requests with the same name keep a line each", async () => {
  assert.equal((await open({ blocks: [card("tk_1"), card("tk_2")] })).lines().length, 2);
});

test("any other link is still a link", async () => {
  const link = { type: "link_card", data: { icon: "record", lead: "Record", title: "Prices", target: { type: "record", id: "rec_prices01" } } };
  assert.deepEqual((await open({ blocks: [link] })).lines(), ["Record: Prices"]);
});

test("the line of a card says what the thing is and opens it, and names nothing this reader may not open", async () => {
  const card = (extra: object): Block => ({ type: "link_card", data: { icon: "task", lead: "Task moved", title: "Send the report", target: { type: "task", id: "tsk_report01" }, ...extra } });
  const open_ = async (extra: object): Promise<{ text: string; open?: unknown }> => {
    const { client } = world({ blocks: [card(extra)] });
    const got = (await createLiveProvider(client, maps, createTestClock(NOW)).get("room.thread", { id: "c:th_c" })) as { messages: { k: string; text?: string; open?: unknown }[] };
    const line = got.messages.find((m) => m.k === "line");
    return { text: line?.text ?? "", ...(line?.open ? { open: line.open } : {}) };
  };
  assert.deepEqual(await open_({ body: "It is due today." }), { text: "Task moved: Send the report", open: { kind: "task", id: "tsk_report01", title: "Send the report" } });
  assert.deepEqual(await open_({ body: "It is due today.", reach: "none" }), { text: "Task moved" });
});

test("an answer that is final is read once, however often the chat is read again", async () => {
  const { change, calls } = await open(DENIED);
  const reads = (): number => calls.filter((c) => c === "tasks.history").length;
  const before = reads();
  await change({});
  assert.equal(reads(), before);
});

test("the phone says the same", async () => {
  const { client } = world(DENIED);
  const got = (await createLiveProvider(client, phoneMaps, createTestClock(NOW)).get("phone.thread", { id: "c:th_c" })) as { messages: { k: string; t?: string }[] };
  assert.ok(got.messages.some((m) => m.t === "Denied: Create an agent"), JSON.stringify(got.messages));
});

test("an answered request to make a note says what it was, as allowed or denied", async () => {
  const note = held("notes.create", { title: "Harbor rates" });
  assert.deepEqual((await open({ ...ALLOWED, asks: note })).lines(), ['Allowed: Create a note, "Harbor rates"']);
  assert.deepEqual((await open({ ...DENIED, asks: note })).lines(), ['Denied: Create a note, "Harbor rates"']);
});

test("the name of the thing is on the line, in quotes, and hides nothing", async () => {
  const named = held("agents.create", { name: "Bookkeeper\u202e", role: "Keeps the books" }, "create an agent");
  assert.deepEqual((await open({ ...DENIED, asks: named })).lines(), ['Denied: Create an agent, "Bookkeeper\\u202e"']);
  const mail = held("mail.send", { to: [{ address: "dana@example.test" }], subject: "Fee\u202e", text: "Hi" });
  assert.deepEqual((await open({ ...ALLOWED, asks: mail })).lines(), ['Allowed: Email dana@example.test, "Fee\\u202e"']);
});

test("one yes is one line: who answered is said on the request's own line, and the engine's separate note is not drawn", async () => {
  const note = (request: string): Block => ({ type: "turn_status", data: { state: "note", text: "Approved by Olivia", request, by: "Olivia" } });
  const one = await open({ ...ALLOWED, blocks: [card(), note("tk_1")] });
  assert.deepEqual(one.lines(), ["Allowed by Olivia: Create an agent"]);
  // a note for a request this chat does not show keeps its own words
  const other = await open({ ...ALLOWED, blocks: [note("tk_9")] });
  assert.deepEqual(other.lines(), ["Approved by Olivia"]);
});

test("an outside tool is named as a tool, with the server it is on", async () => {
  const r = await open({ ...ALLOWED, asks: held("engine.mcp.call", { server: "deepwiki", tool: "ask_wiki_question", input: { repoName: "a/b" } }) });
  assert.ok(r.lines().includes('Allowed: Use the tool "ask wiki question" from deepwiki'), r.lines().join(" | "));
});
