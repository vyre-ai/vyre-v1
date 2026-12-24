// A file attached in a chat goes with the message, shows in the chat, and is never lost when the send fails.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { keepIn } from "../outbox.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import type { ThreadView } from "./queries.ts";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { textOf } from "./vnode.ts";
import { msgView } from "./view.ts";
import { acts, settle } from "./test-boot.ts";

const file = (name: string): File => new File(["hello"], name, { type: "text/plain" });

async function room(send: (input: unknown) => Promise<unknown>) {
  keepIn({ getItem: () => null, setItem: () => undefined });
  const sample = createSampleData();
  const clock = createTestClock();
  const opened: unknown[] = [];
  const data: SurfaceCtx["data"] = { ...sample.data, act: (a, i) => (a === "room.send" ? send(i) : sample.data.act(a, i)) };
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, pickFile: async () => [file("plan.txt")], onAction: () => undefined, onOpen: (t) => opened.push(t) };
  const r = createRoom(ctx, () => undefined);
  await r.ready;
  await r.act("attach");
  await settle();
  return { r, opened };
}

test("a chosen file shows above the box and goes with the words", async () => {
  const sent: { text: string; files: File[] }[] = [];
  const { r } = await room(async (i) => (sent.push(i as never), { ok: true }));
  assert.match(textOf(r.tree()), /plan\.txt/);
  r.input("field", "Here it is");
  await r.act("send");
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.text, "Here it is");
  assert.deepEqual(sent[0]?.files.map((f) => f.name), ["plan.txt"]);
  assert.equal(r.state.draft, "");
  assert.equal(acts(r, "drop-file").length, 0);
});

test("a file can go without words, and Enter pressed twice sends it once", async () => {
  let answer = (): void => undefined;
  const sent: unknown[] = [];
  const { r } = await room((i) => (sent.push(i), new Promise((done) => (answer = () => done({ ok: true })))));
  r.key("field", "Enter");
  r.key("field", "Enter");
  await settle();
  assert.equal(sent.length, 1);
  assert.match(textOf(r.tree()), /Sending/);
  answer();
  await settle();
  assert.doesNotMatch(textOf(r.tree()), /plan\.txt/);
});

test("when it does not get through, the words and the file stay, it says so, and trying again is the same request", async () => {
  const keys: string[] = [];
  let down = true;
  const { r } = await room(async (i) => {
    keys.push((i as { key: string }).key);
    if (down) throw Object.assign(new Error("x"), { sentence: "No connection." });
    return { ok: true };
  });
  r.input("field", "Here it is");
  await r.act("send");
  await settle();
  assert.equal(r.state.draft, "Here it is");
  assert.match(textOf(r.tree()), /plan\.txt/);
  assert.match(textOf(r.tree()), /No connection\. Your words and files are still here\./);
  down = false;
  await r.act("send");
  await settle();
  assert.equal(keys[1], keys[0]);
  assert.equal(r.state.draft, "");
});

test("on the product the file is stored first, then posted, and the message shows it by name; pressing it opens it", async () => {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const answers: Record<string, unknown> = {
    "files.tree": { roots: [{ key: "personal", folderId: "fld_p" }] },
    "files.list": { folders: [{ name: "Chat uploads", folderId: "fld_c" }] },
    "files.create": { file: { fileId: "fil_1" } },
    "files.get": { file: { fileId: "fil_1", name: "plan.txt", size: 2048 } },
    "chat.post": { message: { messageId: "m9" } },
    "chat.messages.list": { messages: [{ messageId: "m9", threadSeq: 1, author: { kind: "person", id: "usr_me" }, kind: "text", body: "", blocks: [], createdAt: 1, attachments: ["fil_1"] }], hasMore: false },
  };
  const client: LiveClient = { call: async (cap, input) => (calls.push({ cap, input: input as never }), answers[cap]) };
  const data = createLiveProvider(client, maps, createTestClock(2));
  await data.act("room.send", { thread: "th_1", text: "", key: "k1", files: [file("plan.txt")] });
  assert.deepEqual(calls.map((c) => c.cap), ["files.tree", "files.list", "files.create", "chat.post"]);
  assert.equal(calls[2]?.input["folderId"], "fld_c");
  assert.deepEqual(calls[3]?.input["attachments"], ["fil_1"]);
  const view = (await data.get("room.thread", { thread: "th_1" })) as ThreadView;
  const m = view.messages[0];
  assert.ok(m && m.k === "m", "a message of files alone is still a message");
  assert.deepEqual(m.blocks, [{ kind: "file", name: "plan.txt", meta: "2 KB", id: "fil_1" }]);
});

test('files handed over by the shell box are refused, so the shell keeps them and nothing is sent without them', async () => {
  const sent: unknown[] = [];
  const { r } = await room(async (i) => (sent.push(i), { ok: true }));
  assert.equal(r.say('Here it is', [file('other.txt')]), false);
  await settle();
  assert.equal(sent.length, 0);
});

test("words sent with a file that did not get through are still there after a reload, and it asks for the file again", async () => {
  const { r } = await room(async () => { throw new Error("offline"); });
  const m = new Map<string, string>();
  const disk = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  keepIn(disk);
  r.input("field", "Here it is");
  await r.act("send");
  await settle();
  assert.match(textOf(r.tree()), /only the words are kept/);
  keepIn(disk);
  const sample = createSampleData();
  const clock = createTestClock();
  const again = createRoom({ view: "room", id: "calls", theme: "light", data: sample.data, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined }, () => undefined);
  await again.ready;
  assert.equal(again.state.draft, "Here it is");
  assert.match(textOf(again.tree()), /Choose plan\.txt again/);
});

test("your own message shows the file that went with it", async () => {
  const { r } = await room(async () => ({ ok: true }));
  const node = msgView(r.state, { k: "m", id: "m1", by: r.state.me, at: "10:00", text: "Here it is", blocks: [{ kind: "file", name: "plan.txt", meta: "5 B" }] } as never, null);
  assert.match(textOf(node), /plan\.txt/);
});

test("the same file chosen again after a reload is the same request, so a lost answer does not post it twice; another file is not", async () => {
  for (const [name, same] of [["plan.txt", true], ["other.txt", false]] as const) {
    const keys: string[] = [];
    const send = async (i: unknown): Promise<unknown> => {
      keys.push((i as { key: string }).key);
      if (keys.length === 1) throw new Error("the answer was lost");
      return { ok: true };
    };
    const { r } = await room(send);
    const m = new Map<string, string>();
    const disk = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    keepIn(disk);
    r.input("field", "Here it is");
    await r.act("send");
    await settle();
    keepIn(disk); // the page is loaded again
    const sample = createSampleData();
    const clock = createTestClock();
    const data: SurfaceCtx["data"] = { ...sample.data, act: (a, i) => (a === "room.send" ? send(i) : sample.data.act(a, i)) };
    const again = createRoom({ view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, pickFile: async () => [file(name)], onAction: () => undefined, onOpen: () => undefined }, () => undefined);
    await again.ready;
    await again.act("attach");
    await settle();
    await again.act("send");
    await settle();
    assert.equal(keys.length, 2);
    assert.equal(keys[1] === keys[0], same, name);
  }
});
