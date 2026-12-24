// The Chrome surface over a fake capability client: the side reads the goal and its chat, send posts to the chat, and what has no capability falls back (and is counted as a gap).
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { createMaps, heldFromEvent, withHeld, withoutHeld } from "./live.ts";
import type { Side } from "./queries.ts";

const NOW = Date.UTC(2026, 11, 17, 10, 0);
const goalsGet = {
  goal: { id: "gol_1", title: "Lab 8", finish: { kind: "number", line: "300 registrations", target: 300 }, deadline: NOW + 86_400_000, owner: "usr_me", leadAgentId: "agt_mira", helpers: [{ kind: "agent", id: "agt_sage" }], budget: {}, rhythm: { every: "day" }, zone: "UTC", permissions: [], status: "active", progress: { value: 10 }, spentMicros: 0, createdAt: NOW - 86_400_000, threadId: "thr_1" },
  tasks: [], waiting: [], activity: [],
};

function client(calls: { cap: string; input: unknown }[]): LiveClient {
  return {
    async call(cap, input) {
      calls.push({ cap, input });
      if (cap === "agents.state") return { open: false };
      if (cap === "agents.open") return { open: true };
      if (cap === "agents.close") return { open: false };
      if (cap === "goals.get") return goalsGet;
      if (cap === "agents.list") return { agents: [{ id: "agt_mira", name: "Mira" }] };
      if (cap === "chat.messages.list") return { messages: [{ messageId: "msg_1", author: { kind: "person", id: "usr_me" }, kind: "text", body: "Where are we?", createdAt: NOW }, { messageId: "msg_2", author: { kind: "agent", id: "agt_mira" }, kind: "agent", body: "10 of 300.", createdAt: NOW }] };
      return {};
    },
  };
}

test("the side is the goal and its chat: project, lead, names, messages from the chat, no invented held card", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const c = client(calls);
  const p = createLiveProvider(c, createMaps((cap, i) => c.call(cap, i)), createTestClock());
  const s = (await p.get("chrome.side", { project: "gol_1" })) as Side;
  assert.deepEqual(s.project, { id: "gol_1", name: "Lab 8" });
  assert.equal(s.lead, "agt_mira");
  assert.equal(s.names.agt_mira, "Mira");
  assert.deepEqual(s.messages.map((m) => [m.by, m.text]), [["you", "Where are we?"], ["agt_mira", "10 of 300."]]);
  assert.deepEqual(s.held, []);
  assert.ok(calls.some((x) => x.cap === "chat.messages.list" && (x.input as { threadId: string }).threadId === "thr_1"));
});

test("goal.snap is the goal surface's own map, and send posts to the chat", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const c = client(calls);
  const p = createLiveProvider(c, createMaps((cap, i) => c.call(cap, i)), createTestClock());
  const snap = (await p.get("goal.snap", { id: "gol_1" })) as { sentence: string };
  assert.equal(snap.sentence, "300 registrations");
  await p.act("chrome.send", { thread: "thr_1", text: "Hello" });
  assert.deepEqual(calls.at(-1), { cap: "chat.post", input: { threadId: "thr_1", body: "Hello" } });
  await assert.rejects(p.act("chrome.approve", { id: "h1" }), /cannot be answered/i);
});

test("a held event from the extension is a card; the same id again replaces it, a new id adds one", () => {
  const first = { event: "held" as const, id: "hld_1", kind: "send", why: "A send waits for you.", summary: "About to send 1 request", card: { requests: ["POST /api/send"] } };
  const card = heldFromEvent(first);
  assert.deepEqual(card, { id: "hld_1", title: "About to send 1 request", rule: "A send waits for you.", kind: "send", requests: ["POST /api/send"] });
  const grown = withHeld([card], { ...first, summary: "About to send 3 requests", card: { requests: [{ line: "POST /a" }, "POST /b", { text: "POST /c" }] } });
  assert.equal(grown.length, 1);
  assert.equal(grown[0]!.title, "About to send 3 requests");
  assert.deepEqual(grown[0]!.requests, ["POST /a", "POST /b", "POST /c"]);
  const two = withHeld(grown, { event: "held", id: "hld_2", kind: "payment", summary: "Pay $40" });
  assert.deepEqual(two.map((h) => [h.id, h.kind]), [["hld_1", "send"], ["hld_2", "payment"]]);
  assert.equal(heldFromEvent({ event: "held", id: "hld_3", kind: "weird" }).kind, "send");
});

test("the side shows what the person's own Chrome holds, one card per id, with the page's own sends as lines; not connected is no cards", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const base = client(calls);
  let connected = true;
  const c: LiveClient = {
    async call(cap, input) {
      if (cap === "computers.chrome.held")
        return connected
          ? { connected: true, cards: [{ id: "hld_1", kind: "send", agent: { id: "agt_mira", name: "Mira" }, site: "app.instantly.ai", why: "A send waits for you.", summary: "About to send 3 requests", taskId: "tsk_5", holdId: "hld_g1", digest: "dg_5", requests: [{ method: "POST", host: "app.instantly.ai", path: "/api/send", other: false }, { method: "POST", host: "tracker.example", path: "/t", other: true }], expires: 1 }, { id: "hld_2", kind: "payment", why: "A payment waits for you.", summary: "Pay $40", requests: [], expires: 1 }] }
          : { connected: false, cards: [] };
      return base.call(cap, input);
    },
  };
  const p = createLiveProvider(c, createMaps((cap, i) => c.call(cap, i)), createTestClock());
  const s = (await p.get("chrome.side", { project: "gol_1" })) as Side;
  assert.deepEqual(s.held, [
    { id: "hld_1", title: "About to send 3 requests", rule: "A send waits for you.", kind: "send", taskId: "tsk_5", holdId: "hld_g1", digest: "dg_5", requests: ["POST app.instantly.ai/api/send", "POST tracker.example/t (another site)"] },
    { id: "hld_2", title: "Pay $40", rule: "A payment waits for you.", kind: "payment" },
  ]);
  connected = false;
  assert.deepEqual(((await p.get("chrome.side", { project: "gol_1" })) as Side).held, []);
});

test("Allow approves the hold's task and Don't send denies it; a card with no task or an unknown kind is not answered here", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const c = client(calls);
  const p = createLiveProvider(c, createMaps((cap, i) => c.call(cap, i)), createTestClock());
  await p.act("chrome.approve", { id: "hld_1", kind: "payment", taskId: "tsk_5", digest: "dg_5" });
  await p.act("chrome.hold", { id: "hld_ext1", holdId: "hld_g1", taskId: "tsk_5" });
  assert.deepEqual(calls.at(-2), { cap: "tasks.act", input: { taskId: "tsk_5", action: "approve", digest: "dg_5" } });
  assert.deepEqual(calls.at(-1), { cap: "gate.deny", input: { holdId: "hld_g1", taskId: "tsk_5", mode: "drop" } });
  const before = calls.length;
  await assert.rejects(p.act("chrome.approve", { id: "hld_1", kind: "payment" }), /cannot be answered/);
  await assert.rejects(p.act("chrome.approve", { id: "hld_1", kind: "payment", taskId: "tsk_5" }), /cannot be answered/); // no digest: Allow is not asked
  await assert.rejects(p.act("chrome.approve", { id: "hld_1", kind: "weird", taskId: "tsk_5", digest: "dg_5" }), /cannot be answered/);
  await assert.rejects(p.act("chrome.hold", { id: "hld_ext1", taskId: "tsk_5" }), /cannot be answered/);
  await assert.rejects(p.act("chrome.hold", { id: "hld_ext1", holdId: "hld_g1" }), /cannot be answered/);
  assert.equal(calls.length, before, "nothing reached the Space");
});

test("a card removed by id when the extension says its hold is gone", () => {
  const a = heldFromEvent({ event: "held", id: "hld_1", kind: "send", summary: "A" });
  const b = heldFromEvent({ event: "held", id: "hld_2", kind: "send", summary: "B" });
  assert.deepEqual(withoutHeld([a, b], "hld_1").map((h) => h.id), ["hld_2"]);
  assert.deepEqual(withoutHeld([a, b], "hld_9").length, 2);
});

test("the switch for the person's agents reads and sets this Chrome's state through the extension's own operations", async () => {
  const calls: { cap: string; input: unknown }[] = [];
  const p = createLiveProvider(client(calls), createMaps(), createTestClock());
  assert.deepEqual(await p.get("chrome.agents", {}), { open: false });
  assert.deepEqual(await p.act("chrome.agents.open", {}), { open: true });
  assert.deepEqual(await p.act("chrome.agents.close", {}), { open: false });
  assert.deepEqual(calls.map((c) => c.cap), ["agents.state", "agents.open", "agents.close"]);
});
