// Talk has no voice key: the card in the chat takes it in one field, and it goes to the Vault call and nowhere else. ElevenLabs is a stub here: no call leaves the machine.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { DataError } from "../provider/types.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps, messagesOf } from "./live.ts";
import { createRoom } from "./room.ts";
import { q, settle } from "./test-boot.ts";
import { findAll, textOf } from "./vnode.ts";

const NOW = 1797498000000;
const KEY = "el-SECRET0123456789abcdefghij";
const SLOT = (scope: string): string => `voice:${scope}:elevenlabs api_key`;
type Row = Parameters<typeof messagesOf>[0];
const row = (scope: "mine" | "space", n = 1) => ({ messageId: "m" + n, threadSeq: n, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [{ type: "talk_key", v: 1, id: "b" + n, traceId: "t", data: { provider: "elevenlabs", scope } }] }) as unknown as Row;

async function open(g: { scope?: "mine" | "space"; admin?: boolean; on?: boolean; rows?: number; refuse?: string } = {}) {
  const scope = g.scope ?? "mine";
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const server = { own: g.on === true, space: g.on === true && scope === "space" };
  const listeners: (() => void)[] = [];
  const thread = { threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW, lastMessageAt: NOW, listed: true };
  const connect = (which: "own" | "space") => () => {
    if (g.refuse) throw new DataError(g.refuse);
    server[which] = true;
    queueMicrotask(() => listeners.forEach((l) => l()));
    return {};
  };
  const answers: Record<string, () => unknown> = {
    "threads.list": () => ({ threads: [thread] }),
    "chat.messages.list": () => ({ messages: Array.from({ length: g.rows ?? 1 }, (_, i) => row(scope, i + 1)), hasMore: false }),
    "engine.live_turns": () => ({ turns: [] }),
    "talk.status": () => ({ provider: "elevenlabs", source: server.space ? "space" : server.own ? "own" : "none", spaceOn: server.space, mayManage: g.admin === true, on: server.own || server.space, speaks: false }),
    "talk.connect": connect("own"),
    "talk.space.connect": connect("space"),
  };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "agt_a", name: "Mira", kind: "agent" }] : {}), subscribe: () => () => undefined } as LiveClient["session"],
    call: async (cap, input) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      const f = answers[cap];
      if (!f) throw new Error("unexpected " + cap);
      return f();
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const buttons = () => findAll(room.tree(), (v) => v.tag === "button" && v.act === "answer");
  const press = async (label: string): Promise<void> => {
    const b = buttons().find((x) => textOf(x) === label);
    assert.ok(b, `a button ${label}`);
    await room.act(b.act ?? "", b.data as Record<string, string>);
    await settle();
  };
  const boxes = () => findAll(room.tree(), (v) => v.tag === "input" && !!v.data?.["secret"]);
  const sent = () => calls.filter((c) => c.cap === "talk.connect" || c.cap === "talk.space.connect");
  return { room, press, buttons, boxes, sent, asked: () => calls.map((c) => c.cap), cards: () => q(room, "askc").length, text: () => textOf(room.tree()), tree: () => JSON.stringify(room.tree()) };
}

test("one hidden field, and what is pasted goes once to the call that keeps it in the Vault", async () => {
  const s = await open();
  assert.equal(s.cards(), 1);
  assert.match(s.text(), /Mira needs an ElevenLabs key to talk/);
  assert.equal(s.boxes().length, 1);
  assert.equal(s.boxes()[0]!.attrs?.["type"], "password");
  s.room.input(`secret:${SLOT("mine")}`, KEY);
  assert.ok(!s.tree().includes("SECRET"), "the key is not in the drawn tree");
  await s.press("Turn on Talk");
  const [call, ...more] = s.sent();
  assert.equal(more.length, 0);
  assert.equal(call!.cap, "talk.connect");
  assert.equal(call!.input["provider"], "elevenlabs");
  assert.deepEqual(call!.input["fields"], [{ key: "api_key", value: KEY, secret: true }]);
  assert.ok(call!.input["idempotencyKey"]);
  assert.equal(s.cards(), 0);
  assert.match(s.text(), /Talk is on/);
});

test("a press with nothing pasted says so and calls nothing", async () => {
  const s = await open();
  await s.press("Turn on Talk");
  assert.equal(s.sent().length, 0);
  assert.match(s.text(), /Paste the key first/);
  assert.equal(s.cards(), 1);
});

test("an admin turns it on for everyone", async () => {
  const s = await open({ scope: "space", admin: true });
  s.room.input(`secret:${SLOT("space")}`, KEY);
  await s.press("Turn on for everyone");
  assert.deepEqual(s.sent().map((c) => c.cap), ["talk.space.connect"]);
  assert.match(s.text(), /Talk is on/);
});

test("somebody who is not an admin has no field for the company's key", async () => {
  const s = await open({ scope: "space" });
  assert.equal(s.boxes().length, 0);
  assert.equal(s.buttons().length, 0);
  assert.match(s.text(), /Ask an admin to add it/);
});

test("Talk that is already on is one line, and posting the card twice draws one", async () => {
  const on = await open({ on: true });
  assert.equal(on.cards(), 0);
  assert.match(on.text(), /Talk is on/);
  const twice = await open({ rows: 2 });
  assert.equal(twice.cards(), 1);
});

test("a refused key leaves the card as it was", async () => {
  const s = await open({ refuse: "ElevenLabs did not accept that key. Check it and try again." });
  s.room.input(`secret:${SLOT("mine")}`, KEY);
  await s.press("Turn on Talk");
  assert.match(s.text(), /did not accept that key/);
  assert.ok(!s.tree().includes("SECRET"));
  assert.equal(s.cards(), 1);
  assert.equal(s.boxes().length, 1);
});

test("the card is not looked up as a task, which the server would refuse", async () => {
  const s = await open();
  assert.equal(s.cards(), 1);
  assert.deepEqual(s.asked().filter((c) => c === "tasks.get"), []);
});
