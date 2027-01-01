// A card that waits for a yes can be set aside without answering: nothing is allowed or denied, the chat keeps one quiet line, and Bring back shows the card again.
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

async function open(o: { plan?: boolean; assigned?: string; approver?: string } = {}) {
  const world: { setAside?: boolean; urgent?: boolean } = {};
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
        return Promise.resolve({ task: { id: "tk_1", kind: "approve", source: { kind: o.plan ? "chat" : "gate", id: "hld_1" }, state: "awaiting_approval", title: "Approve: Create an agent", assigned: { type: "person", id: o.assigned ?? "usr_me" }, ...(o.approver ? { approver: { kind: o.approver, id: "x_1" } } : {}), blocks: [HELD], actions: [], ...(world.urgent ? { priority: "urgent" } : {}), ...(world.setAside ? { setAside: true, snoozedUntil: Date.UTC(2100, 0, 1) } : {}) } });
      if (cap === "tasks.snooze") {
        sent.push([cap, input]);
        const { aside } = input as { aside?: boolean };
        if (!aside) delete world.setAside;
        else world.setAside = true;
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
  const changed = async (): Promise<void> => {
    listeners.forEach((l) => l());
    await settle();
    await settle();
  };
  return { room, sent, world, press, changed, cards: () => q(room, "askc").length + q(room, "askbar").length, lines: () => q(room, "ref").map(textOf) };
}

for (const plan of [false, true]) {
  const kind = plan ? "a plan card" : "an ask bar";
  test(`${kind} is set aside with no yes and no no, and brought back`, async () => {
    const c = await open({ plan });
    assert.equal(c.cards(), 1);
    await c.press("qaway");
    assert.equal(c.cards(), 0);
    assert.ok(c.lines().some((l) => l.startsWith("Set aside:")), c.lines().join("|"));
    assert.ok(c.lines().some((l) => /^Set aside: .*/.test(l) && (plan ? l.includes("Move the files") : l.includes("create an agent"))), "the line names what was put away: " + c.lines().join("|"));
    assert.equal(c.sent.length, 1, "only the put-away went to the server: " + JSON.stringify(c.sent));
    assert.deepEqual(c.sent[0], ["tasks.snooze", { taskId: "tk_1", aside: true }]);
    await c.press("qaback");
    assert.deepEqual(c.sent[1], ["tasks.snooze", { taskId: "tk_1", until: null }]);
    assert.equal(c.cards(), 1);
  });
}

test("a request that becomes urgent while its card is open says so, and stops saying so", async () => {
  const c = await open();
  const said = (): string => q(c.room, "urg").map(textOf).join("|");
  assert.equal(said(), "");
  c.world.urgent = true;
  await c.changed();
  assert.equal(said(), "Urgent");
  assert.equal(q(c.room, "chg").length, 0, "its words are the same, so it does not say Changed");
  c.world.urgent = false;
  await c.changed();
  assert.equal(said(), "");
});

test("somebody else's card has no cross: only the one it waits for may put it away", async () => {
  const c = await open({ assigned: "usr_other" });
  assert.equal(c.cards(), 1);
  assert.equal(acts(c.room, "qaway").length, 0);
});

test("the phone knows both presses", () => {
  for (const name of ["room.hold.put_away", "room.hold.bring_back"]) assert.ok(phoneMaps.act![name], name);
});

test("an ask that a role or a group can answer has no cross, and can still be answered", async () => {
  for (const approver of ["role", "group"]) {
    const c = await open({ approver });
    assert.equal(acts(c.room, "qaway").length, 0, approver);
    assert.equal(c.cards(), 1, approver);
  }
  assert.equal(acts((await open({ approver: "person" })).room, "qaway").length, 1);
});
