// Walk 3 on /v2: the default Assistant's one fixed face, a chat's name and never its id, a reply that arrives shows without a reload, a failed turn says so and offers Try again.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { knowFaces, recipe } from "../faces/shapes.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, textOf, walk } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { q, settle } from "./test-boot.ts";

const NOW = 1797498000000;

interface Rig {
  messages: unknown[];
  calls: { cap: string; input: unknown }[];
  actions: { type: string; [k: string]: unknown }[];
  clock: ReturnType<typeof createTestClock>;
  client: LiveClient;
}
function rig(title?: string): Rig {
  const rg: Rig = { messages: [], calls: [], actions: [], clock: createTestClock(NOW), client: null as never };
  const msg = (id: string, seq: number, author: { kind: string; id: string }, kind: string, body: string, blocks: unknown[] = []) => ({ messageId: id, threadSeq: seq, author, kind, body, blocks, createdAt: NOW - 600_000 + seq, depth: 0, attachments: [], reactions: [], pinned: false });
  rg.messages = [msg("m1", 1, { kind: "person", id: "usr_me" }, "text", "Hello there")];
  (rg as { msg: typeof msg }).msg = msg;
  rg.client = {
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_9f2c4a1b7d3e", name: "Assistant", kind: "agent" }] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      rg.calls.push({ cap, input });
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_1", kind: "chat", ...(title ? { title } : {}), starter: "usr_me", agents: [{ agentId: "agt_9f2c4a1b7d3e", mode: "lead" }], members: [], createdAt: NOW - 700_000, listed: true, planMode: false }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: rg.messages, hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      if (cap === "engine.turn.retry") return Promise.resolve({});
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  return rg;
}
async function open(rg: Rig, repaint: () => void = () => {}): Promise<ReturnType<typeof createRoom>> {
  const ctx: SurfaceCtx = { view: "room", id: "c:th_1", theme: "light", data: createLiveProvider(rg.client, maps, rg.clock), now: rg.clock.now, later: rg.clock.later, onAction: (a) => rg.actions.push(a), onOpen: () => {} };
  const room = createRoom(ctx, repaint);
  await room.ready;
  await settle();
  return room;
}

test("the default Assistant has one fixed, neutral face, and no hashed face is brown", async () => {
  assert.deepEqual(recipe("assistant"), { shape: "dome", colour: "sky", feature: "cheeks" });
  for (let i = 0; i < 2000; i++) assert.notEqual(recipe("agt_" + (i * 2654435761).toString(16)).colour, "cocoa", "no brown face for any id");
  const rg = rig();
  const room = await open(rg);
  const looks: string[] = [];
  walk(room.tree(), (v) => {
    if (v.draw?.kind === "face") looks.push(v.draw.id);
    if (v.draw?.kind === "stack") looks.push(...v.draw.ids);
  });
  assert.ok(looks.length > 0 && looks.every((l) => l === "agt_9f2c4a1b7d3e"), "the chat draws the agent by its id, whatever it is called: " + looks.join());
});

test("an agent called Assistant wears in its chat the face saved for it, the one its page shows", async () => {
  knowFaces([{ agentId: "agt_9f2c4a1b7d3e", face: "ivan-s-assistant" }]);
  const rg = rig();
  const room = await open(rg);
  const looks: string[] = [];
  walk(room.tree(), (v) => {
    if (v.draw?.kind === "face") looks.push(v.draw.id);
  });
  assert.ok(looks.length > 0);
  for (const l of looks) assert.deepEqual(recipe(l), recipe("ivan-s-assistant"));
});

test("a chat's name is its title, else its agent, and the shell is told it", async () => {
  const titled = rig("Pricing page");
  await open(titled);
  assert.deepEqual(titled.actions.find((a) => a.type === "thread"), { type: "thread", id: "th_1", title: "Pricing page" });
  const bare = rig();
  const room = await open(bare);
  assert.equal(bare.actions.find((a) => a.type === "thread")?.["title"], "Assistant");
  assert.doesNotMatch(textOf(room.tree()), /thr_|th_1|usr_|agt_/);
});

test("a reply that arrives shows without a reload, and a re-read that found nothing new does not redraw", async () => {
  const rg = rig();
  let paints = 0;
  const room = await open(rg, () => paints++);
  assert.doesNotMatch(textOf(room.tree()), /Hi, I am here/);
  const quiet = paints;
  rg.clock.advance(4000);
  await settle();
  assert.equal(paints, quiet, "nothing new, nothing redrawn");
  rg.messages.push((rg as unknown as { msg: (...a: unknown[]) => unknown }).msg("m2", 2, { kind: "agent", id: "agt_9f2c4a1b7d3e" }, "agent", "Hi, I am here"));
  rg.clock.advance(4000);
  await settle();
  assert.match(textOf(room.tree()), /Hi, I am here/);
  room.destroy();
  const calls = rg.calls.length;
  rg.clock.advance(20000);
  await settle();
  assert.equal(rg.calls.length, calls, "a closed room reads nothing more");
});

test("a failed turn says so in one plain line with the reason, and Try again runs the turn again", async () => {
  const rg = rig("Pricing page");
  const failed = { type: "turn_status", v: 1, id: "b1", traceId: "t", data: { state: "failed", code: "engine.cli_error", turnId: "tu_9", exit: 1 } };
  rg.messages.push((rg as unknown as { msg: (...a: unknown[]) => unknown }).msg("m2", 2, { kind: "agent", id: "agt_9f2c4a1b7d3e" }, "agent", "", [failed]));
  const room = await open(rg);
  const line = q(room, "failc")[0] as VNode;
  assert.ok(line, "the failure shows");
  assert.match(textOf(line), /The engine stopped before it replied\./);
  assert.match(textOf(line), /Try again\./, "the reason says what to do");
  const btn = findAll(line, (v) => v.act === "retry")[0] as VNode;
  assert.equal(textOf(btn), "Try again");
  await room.act("retry", btn.data as Record<string, string>);
  assert.deepEqual(rg.calls.find((c) => c.cap === "engine.turn.retry")?.input, { turnId: "tu_9" });
});
