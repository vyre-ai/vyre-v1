// Somebody is taken out of a chat while they have it open: its words leave the screen, one sentence says why, and nothing is offered that the server would refuse.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { SHUT } from "../provider/shut.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { findAll, textOf } from "./vnode.ts";
import { settle } from "./test-boot.ts";

const NOW = 1797498000000;
const MESSAGE = { messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_me" }, kind: "text", body: "What is the code?", blocks: [], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
const THREAD = { threadId: "th_c", kind: "chat", title: "Office", agents: [], members: [], createdAt: NOW };

async function open({ told, writing }: { told: boolean; writing: boolean }) {
  let refusal = "";
  const asked: string[] = [];
  const heard = new Set<() => void>();
  const client = {
    ...(told ? { changes: { every: true, subscribe: (f: () => void) => (heard.add(f), () => heard.delete(f)) } } : { changes: { every: true, subscribe: () => () => {} } }),
    session: { read: (k: string) => (k === "me" ? { id: "usr_me", name: "Ben" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap: string) => {
      asked.push(cap);
      if (refusal) return Promise.reject(Object.assign(new Error("refused " + cap), { code: refusal }));
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [MESSAGE], hasMore: false });
      if (cap === "threads.get") return Promise.resolve({ thread: THREAD });
      if (cap === "threads.list") return Promise.resolve({ threads: [THREAD] });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: writing ? [{ agentId: "agt_a" }] : [] });
      if (cap === "sites.chat_viewing") return Promise.resolve({});
      return Promise.reject(new Error("refused " + cap));
    },
  } as unknown as LiveClient;
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  const acts = (): string[] => findAll(room.tree(), (v) => v.act !== undefined).map((v) => String(v.act));
  return {
    asked,
    acts,
    text: () => textOf(room.tree()),
    box: () => findAll(room.tree(), (v) => v.tag === "textarea").length,
    async refuses(code: string) {
      refusal = code;
      for (const f of [...heard]) f();
      await settle();
    },
    async waits(ms: number) {
      for (let done = 0; done < ms; done += 1000) {
        clock.advance(1000);
        await settle();
      }
    },
  };
}

const shutNow = (c: Awaited<ReturnType<typeof open>>): void => {
  assert.ok(c.text().includes(SHUT), c.text());
  assert.ok(!c.text().includes("What is the code?"), "nothing of the chat stays on screen");
  assert.equal(c.box(), 0, "no box to write in");
  assert.equal(c.acts().includes("stop"), false, "no Stop");
};

for (const [name, code] of [["taken out of the chat or its project", "permission.not_found"], ["removed from the company", "permission.suspended"]] as const) {
  test(name + " while an agent writes: the open chat says so at once", async () => {
    const c = await open({ told: true, writing: true });
    assert.match(c.text(), /What is the code\?/);
    assert.ok(c.acts().includes("stop"), "an agent is writing and can be stopped");
    await c.refuses(code);
    shutNow(c);
  });
}

test("told of no change, an open chat where an agent writes still notices within seconds", async () => {
  const c = await open({ told: false, writing: true });
  await c.refuses("permission.not_found");
  await c.waits(10_000);
  shutNow(c);
});

test("told of no change, a quiet open chat notices within half a minute, and then asks no more", async () => {
  const c = await open({ told: false, writing: false });
  await c.refuses("permission.not_found");
  await c.waits(31_000);
  shutNow(c);
  const after = c.asked.length;
  await c.waits(120_000);
  assert.equal(c.asked.length, after);
});

test("a read that only failed leaves the chat as it was", async () => {
  const c = await open({ told: true, writing: false });
  await c.refuses("internal.unavailable");
  await c.waits(31_000);
  assert.match(c.text(), /What is the code\?/);
  assert.ok(!c.text().includes(SHUT));
});

/** A project open to the whole company, opened again after somebody was taken out of its main chat: the project still reads, the chat does not. */
async function reopen(channelSays: string) {
  const asked: string[] = [];
  const client = {
    changes: { every: true, subscribe: () => () => {} },
    session: { read: (k: string) => (k === "me" ? { id: "usr_me", name: "Ben" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap: string) => {
      asked.push(cap);
      if (cap === "projects.get") return Promise.resolve({ project: { projectId: "prj_1", title: "Launch", channelId: "ch_1", status: "active", createdAt: NOW } });
      if (cap === "channels.get") return Promise.reject(Object.assign(new Error("refused " + cap), { code: channelSays }));
      if (cap.startsWith("threads.list")) return Promise.resolve({ threads: [] });
      return Promise.reject(new Error("refused " + cap));
    },
  } as unknown as LiveClient;
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "prj_1", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  assert.ok(asked.includes("channels.get"), asked.join());
  return { text: () => textOf(room.tree()), box: () => findAll(room.tree(), (v) => v.tag === "textarea").length };
}

test("opened again after being taken out: the project says the chat is closed to you, with no box", async () => {
  const c = await reopen("validation.not_found");
  assert.ok(c.text().includes(SHUT), c.text());
  assert.equal(c.box(), 0, "no box to write in");
});

test("a main chat that could not be read just now does not close the project", async () => {
  const c = await reopen("internal.unavailable");
  assert.ok(!c.text().includes(SHUT), c.text());
});
