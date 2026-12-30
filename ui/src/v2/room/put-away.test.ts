// A card that waits for a yes can be put away without answering: nothing is allowed or denied, the chat keeps one quiet line, and Bring back shows the card again.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps as phoneMaps } from "../phone/live.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { q, acts, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
const CARD = { type: "link_card", data: { icon: "approval", lead: "Approval", title: "Create an agent", target: { type: "task", id: "tk_1" } } };
const HELD = { type: "approval", data: { cap: "agents.create", act: "x", input: {}, wants: "create an agent" } };
const PARKED = { type: "turn_status", data: { state: "waiting", taskId: "tk_1" } };
const PLAN = { type: "plan", data: { planId: "pl_1", title: "Move the files", taskId: "tk_1", steps: [{ text: "List them" }] } };

async function open(o: { plan?: boolean; assigned?: string } = {}) {
  const world: { snoozedUntil?: number } = {};
  const sent: [string, unknown][] = [];
  const listeners: (() => void)[] = [];
  const block = o.plan ? PLAN : CARD;
  const message = { messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", blocks: [block, PARKED].map((b, i) => ({ ...b, v: 1, id: "b" + i, traceId: "t", state: "waiting" })), createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [message], hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "tasks.get")
        return Promise.resolve({ task: { id: "tk_1", kind: "approve", source: { kind: o.plan ? "chat" : "gate", id: "hld_1" }, state: "awaiting_approval", title: "Approve: Create an agent", assigned: { type: "person", id: o.assigned ?? "usr_me" }, blocks: [HELD], actions: [], ...(world.snoozedUntil ? { snoozedUntil: world.snoozedUntil } : {}) } });
      if (cap === "tasks.snooze") {
        sent.push([cap, input]);
        const until = (input as { until: number | null }).until;
        if (until === null) delete world.snoozedUntil;
        else world.snoozedUntil = until;
        listeners.forEach((l) => l());
        return Promise.resolve({ task: {} });
      }
      // everything that would count as an answer
      if (/^(tasks\.(act|decide|transition)|chat\.(approve_plan|plan\.reject|answer_block))$/.test(cap)) sent.push([cap, input]);
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  await settle();
  const press = async (act: string): Promise<void> => {
    const b = acts(room, act)[0];
    assert.ok(b, "no button " + act);
    await room.act(act, (b.data ?? {}) as Record<string, string>);
    await settle();
    await settle();
  };
  return { room, sent, world, press, cards: () => q(room, "askc").length, lines: () => q(room, "ref").map(textOf) };
}

for (const plan of [false, true]) {
  const kind = plan ? "a plan card" : "an approval card";
  test(`${kind} is put away with no yes and no no, and brought back`, async () => {
    const c = await open({ plan });
    assert.equal(c.cards(), 1);
    await c.press("qaway");
    assert.equal(c.cards(), 0);
    assert.ok(c.lines().some((l) => l.startsWith("Put away:")), c.lines().join("|"));
    assert.ok(c.lines().some((l) => /^Put away: .*/.test(l) && (plan ? l.includes("Move the files") : l.includes("create an agent"))), "the line names what was put away: " + c.lines().join("|"));
    assert.equal(c.sent.length, 1, "only the put-away went to the server: " + JSON.stringify(c.sent));
    assert.equal(c.sent[0]![0], "tasks.snooze");
    assert.ok((c.sent[0]![1] as { until: number }).until > NOW + 10 * 365 * 86400000);
    await c.press("qaback");
    assert.deepEqual(c.sent[1], ["tasks.snooze", { taskId: "tk_1", until: null }]);
    assert.equal(c.cards(), 1);
  });
}

test("somebody else's card has no cross: only the one it waits for may put it away", async () => {
  const c = await open({ assigned: "usr_other" });
  assert.equal(c.cards(), 1);
  assert.equal(acts(c.room, "qaway").length, 0);
});

test("the phone knows both presses", () => {
  for (const name of ["room.hold.put_away", "room.hold.bring_back"]) assert.ok(phoneMaps.act![name], name);
});
