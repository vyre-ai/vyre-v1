// A chat opened before is there at once from this device, with no request answered yet; what the Space says then replaces it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom } from "./room.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { fakeClient } from "../provider/fake-client.ts";
import { createTestClock } from "../clock.ts";
import { textOf } from "./vnode.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";
import { deliver, keep, keepIn } from "../outbox.ts";
import { createSampleData } from "./sample.ts";

const message = (body: string) => ({ messageId: "msg_1", threadId: "thr_1", threadSeq: 1, kind: "user", author: { kind: "person", id: "usr_adam" }, body, attachments: [], blocks: [], mentions: [], createdAt: 1 });
const row = { threadId: "thr_1", kind: "chat", title: "Pricing", agents: [], members: [{ type: "person", id: "usr_adam" }], createdAt: 1, listed: true, planMode: false, scopeId: "c:thr_1" };
const saved: Record<string, unknown> = {
  "chat.messages.list": { messages: [message("the price is 40 a seat")] },
  "threads.list": { threads: [row] },
};

const open = (recall: (cap: string) => unknown, id = "c:thr_1") => {
  const client = fakeClient();
  client.recall = (cap: string) => recall(cap);
  // the Space has not answered yet
  let answer: () => void = () => undefined;
  const held = new Promise<void>((r) => (answer = r));
  client.answers = { "chat.messages.list": { messages: [message("the price is 45 a seat")] }, "threads.list": { threads: [row] }, "threads.get": { thread: row } };
  const call = client.call;
  client.call = async (cap, input) => (await held, call(cap, input));
  client.session = { read: (k) => (k === "me" ? { id: "usr_adam", name: "Adam" } : []), subscribe: () => () => {} };
  const clock = createTestClock();
  const data = createLiveProvider(client, maps, clock);
  const ctx: SurfaceCtx = { view: "thr_1", id, theme: "light", data, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
  const room = createRoom(ctx, () => undefined);
  room.setWidth(1440);
  return { room, answer: () => answer(), client };
};

test("words waiting for this chat show before the Space answers, once the signed-in person is known", async () => {
  const held = new Map<string, string>();
  keepIn({ getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v) });
  keep({ key: "k1", me: "jordan", thread: "thr_1", text: "Call them on Monday", at: 1000, offline: true });
  const sample = createSampleData();
  const stuck = {
    ...sample.data,
    get: (q: string, i?: unknown) => {
      if (q === "room.thread") return new Promise<never>(() => undefined);
      if (q === "room.head") return Promise.resolve({ project: { id: "", name: "", short: "" }, faces: [], number: "", state: "", trend: [], thread: { id: "thr_1", name: "Pricing" } });
      return sample.data.get(q, i);
    },
  };
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "thr_1", id: "c:thr_1", theme: "light", data: stuck, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
  const room = createRoom(ctx, () => undefined);
  await settle();
  await settle();
  assert.equal(room.state.me, "jordan");
  assert.match(textOf(room.tree()), /Call them on Monday/);
  room.destroy();
  keepIn(null);
});

test("the messages saved on this device are drawn before the Space answers anything, and its answer replaces them", async () => {
  const o = open((cap) => saved[cap]);
  await settle();
  assert.match(textOf(o.room.tree()), /40 a seat/);
  assert.equal(o.client.calls.length, 0, "no request had to come back for it");
  o.answer();
  await o.room.ready;
  await settle();
  assert.match(textOf(o.room.tree()), /45 a seat/);
  assert.doesNotMatch(textOf(o.room.tree()), /40 a seat/);
  o.room.destroy();
});

test("with nothing saved the chat opens as before and shows nothing of anyone", async () => {
  const o = open(() => undefined);
  await settle();
  assert.doesNotMatch(textOf(o.room.tree()), /a seat/);
  o.answer();
  await o.room.ready;
  await settle();
  assert.match(textOf(o.room.tree()), /45 a seat/);
  o.room.destroy();
});

const inProject: Record<string, unknown> = {
  ...saved,
  "projects.get": { project: { title: "Northwind renewal", channelId: "chn_1", folderId: "fld_1" } },
  "channels.get": { channel: { mainThreadId: "thr_1", agents: [] } },
  "threads.list_with_state": { threads: [] },
};

for (const [where, id, kept] of [["a chat opened alone", "c:thr_1", saved], ["a project's chat", "prj_1", inProject]] as const)
  test(`${where}, lost since it was saved: it is taken off the screen when the Space refuses`, async () => {
    const o = open((cap) => kept[cap], id);
    await settle();
    assert.match(textOf(o.room.tree()), /40 a seat/);
    // the lists still answer, with nothing in them; the chat and the project are refused
    o.client.answers = { "threads.list": { threads: [] }, "threads.list_with_state": { threads: [] } };
    o.answer();
    await o.room.ready;
    await settle();
    assert.doesNotMatch(textOf(o.room.tree()), /a seat|Northwind renewal|Pricing/);
    o.room.destroy();
  });

// as the session does it: a read the Space refuses is deleted from what the device saved
for (const [where, project, view] of [["one chat of a project you keep", "prj_1", "thr_1"], ["a chat in a project you lost whole", "prj_gone", "thr_1"]] as const)
  test(`${where}: its saved copy is gone after one opening`, async () => {
    const device = new Map<string, unknown>(Object.entries(inProject));
    device.set("channels.get", { channel: { mainThreadId: "thr_2", agents: [] } });
    const opening = async (): Promise<string> => {
      const client = fakeClient();
      client.recall = (cap: string) => device.get(cap);
      client.answers = { "threads.list_with_state": { threads: [] }, "threads.list": { threads: [] }, ...(project === "prj_1" ? { "projects.get": inProject["projects.get"], "channels.get": device.get("channels.get") } : {}) };
      let answer: () => void = () => undefined;
      const held = new Promise<void>((r) => (answer = r));
      const call = client.call;
      client.call = async (cap, input) => {
        await held;
        try {
          // the lost chat is refused; the project's main chat, when there is one, has nothing in it
          if (cap === "chat.messages.list" && (input as { threadId?: string }).threadId === "thr_2") return { messages: [] };
          return await call(cap, input);
        } catch (e) {
          device.delete(cap);
          throw e;
        }
      };
      client.session = { read: (k) => (k === "me" ? { id: "usr_adam", name: "Adam" } : []), subscribe: () => () => {} };
      const clock = createTestClock();
      const ctx: SurfaceCtx = { view, id: project, theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
      const room = createRoom(ctx, () => undefined);
      room.setWidth(1440);
      await settle();
      const before = textOf(room.tree());
      answer();
      await room.ready.catch(() => undefined); // standard-ok: this room is refused on purpose, the test looks at what is left
      await settle();
      assert.doesNotMatch(textOf(room.tree()), /40 a seat/);
      room.destroy();
      return before;
    };
    assert.match(await opening(), /40 a seat/);
    assert.doesNotMatch(await opening(), /40 a seat/, "the second opening has nothing of it to draw");
  });

for (const [where, id, kept] of [["a chat opened alone", "c:thr_1", saved], ["a project\x27s chat", "prj_1", inProject]] as const)
  test(`${where}, and every read refused: the saved chat does not stay under "did not open"`, async () => {
    const o = open((cap) => kept[cap], id);
    await settle();
    assert.match(textOf(o.room.tree()), /40 a seat/);
    o.client.call = async () => {
      throw Object.assign(new Error("no"), { code: "forbidden" });
    };
    o.answer();
    await o.room.ready.catch(() => undefined); // standard-ok: the refused opening is the case under test
    await settle();
    assert.doesNotMatch(textOf(o.room.tree()), /a seat/);
    o.room.destroy();
  });

test("words that had just arrived when the chat opened stay on the screen until it is drawn", async () => {
  const held = new Map<string, string>();
  keepIn({ getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v) });
  const words = { key: "k2", me: "jordan", thread: "thr_1", text: "Call them on Monday", at: 1000 };
  keep(words);
  const sample = createSampleData();
  let release: () => void = () => undefined;
  const slow = new Promise<void>((r) => (release = r));
  const stuck = {
    ...sample.data,
    get: (q: string, i?: unknown) => {
      if (q === "room.thread") return new Promise<never>(() => undefined);
      if (q === "room.composer") return slow.then(() => sample.data.get(q, i));
      if (q === "room.threads" || q === "threads.list") return new Promise<never>(() => undefined);
      return sample.data.get(q, i);
    },
  };
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "thr_1", id: "c:thr_1", theme: "light", data: stuck, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined };
  await deliver(words, async () => true);
  const room = createRoom(ctx, () => undefined);
  assert.match(textOf(room.tree()), /Call them on Monday/);
  release();
  await settle();
  await settle();
  assert.equal(room.state.view, null);
  assert.match(textOf(room.tree()), /Call them on Monday/);
  room.destroy();
  keepIn(null);
});
