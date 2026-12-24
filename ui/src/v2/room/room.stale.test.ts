// The words on an approval card are the words Allow sends: a request that changes while its card is open is read again, and Allow waits for the person to read it.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { q, settle } from "./test-boot.ts";

const NOW = 1797498000000;

function world(refuse = false) {
  const w = { body: "The fee is 90.", sent: [] as unknown[], tell: () => {} };
  const listeners: (() => void)[] = [];
  w.tell = () => listeners.forEach((l) => l());
  const msg = { messageId: "m2", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", blocks: [{ type: "turn_status", v: 1, id: "b1", traceId: "t", state: "waiting", data: { state: "waiting", taskId: "tk_1" } }], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
  const client: LiveClient = {
    changes: { subscribe: (l) => (listeners.push(l), () => undefined) },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [msg], hasMore: false });
      if (cap === "tasks.get") return Promise.resolve({ task: { id: "tk_1", state: "awaiting_approval", title: "Send the fee", blocks: [{ type: "approval", data: { cap: "mail.send", act: "send", input: { to: [{ address: "dana@example.test" }], subject: "Fee", text: w.body } } }], actions: [] } });
      if (cap === "tasks.act") {
        w.sent.push(input);
        if (!refuse) return Promise.resolve({});
        w.body = "The fee is 900.";
        return Promise.reject(new Error("The draft changed. Read it again, then allow it."));
      }
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  return { w, client };
}

async function open(client: LiveClient) {
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const card = (): string => textOf(q(room, "askc")[0] as VNode);
  const allow = async (): Promise<void> => {
    const b = findAll(q(room, "askc")[0] as VNode, (v) => v.act === "answer")[0] as VNode;
    await room.act("answer", b.data as Record<string, string>);
    await settle();
  };
  return { room, card, allow };
}

test("a request that changes while its card is open shows the new words", async () => {
  const { w, client } = world();
  const { card } = await open(client);
  assert.match(card(), /The fee is 90\./);
  assert.doesNotMatch(card(), /An (wants|needs)/); // an agent with no name yet is "An agent", not "An"
  w.body = "The fee is 900.";
  w.tell();
  await settle();
  assert.match(card(), /The fee is 900\./);
});

test("Allow on words that are no longer the request sends nothing and shows the new words; the next Allow sends", async () => {
  const { w, client } = world();
  const { room, card, allow } = await open(client);
  w.body = "The fee is 900."; // no change event reaches this screen
  await allow();
  assert.deepEqual(w.sent, [], "nothing is sent");
  assert.match(card(), /The fee is 900\./);
  assert.match(textOf(room.tree()), /This changed\. Read it again/);
  await allow();
  assert.equal(w.sent.length, 1);
});

test("after a refused Allow the card shows the new words and why", async () => {
  const { w, client } = world(true);
  const { room, card, allow } = await open(client);
  await allow();
  assert.equal(w.sent.length, 1);
  assert.match(card(), /The fee is 900\./);
  assert.match(textOf(room.tree()), /Read it again/);
});

const NOTE = "This changed while it waited, so nothing was sent. Read it again, then allow it.";

test("a card drawn again after a change does not keep the old summary, and says why once", async () => {
  const { w, client } = world();
  let note = "";
  const call = client.call;
  client.call = (cap, input) => {
    if (cap === "tasks.act") {
      note = NOTE;
      w.body = "The fee is 900.";
      return Promise.reject(Object.assign(new Error(NOTE), { sentence: NOTE }));
    }
    return call(cap, input).then((r) => {
      if (cap === "tasks.get") {
        const task = (r as { task: { summary?: string; blocks: { data: Record<string, unknown> }[] } }).task;
        task.summary = "Email old@example.test";
        if (note) task.blocks[0]!.data["note"] = note;
      }
      return r;
    });
  };
  const { room, card, allow } = await open(client);
  await allow();
  assert.match(card(), /The fee is 900\./);
  assert.doesNotMatch(card(), /old@example/);
  assert.equal(textOf(room.tree()).split("This changed while it waited").length - 1, 1);
});

const refusing = (code: string) => {
  const { client } = world();
  const call = client.call;
  client.call = (cap, input) => (cap === "tasks.get" ? Promise.reject(Object.assign(new Error("There is no task by that name that you can see."), { code })) : call(cap, input));
  return client;
};

test("a request that is someone else\x27s shows no card, so no Allow or Deny", async () => {
  const { room } = await open(refusing("permission.not_found"));
  assert.equal(q(room, "askc").length, 0);
});

test("a request that could not be read for another reason still asks", async () => {
  const { room } = await open(refusing("internal.error"));
  assert.equal(q(room, "askc").length, 1);
});
