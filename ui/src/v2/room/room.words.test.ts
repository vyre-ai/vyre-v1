// Half-written messages stay with the chat they were typed in, beside the ones that were sent and did not arrive.
import assert from "node:assert/strict";
import test from "node:test";
import { FRESH_MS, keepIn } from "../outbox.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createSampleData } from "./sample.ts";
import { boot, settle } from "./test-boot.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
/** Two chats of one project, the first one open, on a server whose answers the test may hold back. */
async function two(over: (d: SurfaceCtx["data"]) => Partial<SurfaceCtx["data"]> = () => ({})) {
  const sample = createSampleData();
  const { room } = await boot({ data: { ...sample.data, ...over(sample.data) } });
  const a = room.state.view!.thread.id;
  const b = room.state.threads.find((t) => t.id !== a)!.id;
  return { room, a, b, go: (id: string) => room.act("thread", { id }) };
}

test("what is half written in one chat is there again on return, and never in the other one", async () => {
  keepIn(disk());
  const { room, a, b, go } = await two();
  room.input("field", "for the first");
  await go(b);
  assert.equal(room.state.draft, "");
  room.input("field", "for the second");
  await go(a);
  assert.equal(room.state.draft, "for the first");
  await go(b);
  assert.equal(room.state.draft, "for the second");
});

test("a message that fails after the person moved on goes back to its own chat, before what was typed there since", async () => {
  keepIn(disk());
  let fail = (): void => undefined;
  const { room, a, b, go } = await two((d) => ({
    act: (n, i) => (n === "room.send" ? new Promise((_, no) => (fail = () => no(new Error("offline")))) : d.act(n, i)),
  }));
  room.input("field", "Call them");
  void room.act("send");
  await settle();
  room.input("field", "on Monday");
  await go(b);
  room.input("field", "other words");
  fail();
  await settle();
  assert.equal(room.state.draft, "other words");
  await go(a);
  assert.equal(room.state.draft, "Call them on Monday");
  await go(b);
  await go(a);
  assert.equal(room.state.draft, "Call them on Monday", "said once, however often the chat is opened");
});

test("a message that grew too old to send by itself is shown beside what is half written, once", async () => {
  const kept = disk();
  keepIn(kept);
  const { room, a, b, go } = await two();
  room.input("field", "and bring the list");
  await go(b);
  kept.setItem("vyre.unsent", JSON.stringify([{ key: "k1", me: room.state.me, thread: a, text: "Call them", at: room.state.now! - FRESH_MS - 1 }]));
  await go(a);
  assert.equal(room.state.draft, "Call them and bring the list");
  await go(b);
  await go(a);
  assert.equal(room.state.draft, "Call them and bring the list");
});

test("Enter while another chat is still opening does not send that chat's words to the one before", async () => {
  keepIn(disk());
  let hold = false;
  let answer = (): void => undefined;
  const sent: unknown[] = [];
  const { room, a, b, go } = await two((d) => ({
    get: (n, i) => (hold && n === "room.thread" ? new Promise<void>((r) => (answer = r)).then(() => d.get(n, i)) : d.get(n, i)),
    act: (n, i) => (n === "room.send" && sent.push(i), d.act(n, i)),
  }));
  await go(b);
  room.input("field", "only for the second");
  await go(a);
  hold = true;
  const opening = go(b);
  await settle();
  room.key("field", "Enter");
  await settle();
  assert.deepEqual(sent, []);
  hold = false;
  answer();
  await opening;
  assert.equal(room.state.draft, "only for the second");
});

test("a link to another chat of the project takes the box along: words stay with their chat, and what is sent goes to the one shown", async () => {
  keepIn(disk());
  const sent: { thread?: string; text?: string }[] = [];
  const { room, a, b } = await two((d) => ({ act: (n, i) => (n === "room.send" && sent.push(i as { thread: string; text: string }), d.act(n, i)) }));
  room.input("field", "for the first");
  room.setCtx({ view: b });
  await settle();
  assert.equal(room.state.view?.thread.id, b);
  assert.equal(room.state.draft, "");
  room.input("field", "for the second");
  void room.act("send");
  await settle();
  assert.deepEqual(sent.map((s) => [s.thread, s.text]), [[b, "for the second"]]);
  room.setCtx({ view: a });
  await settle();
  assert.equal(room.state.draft, "for the first");
});

for (const [how, move] of [
  ["a link", (r: Awaited<ReturnType<typeof two>>, id: string) => void r.room.setCtx({ view: id })],
  ["the list", (r: Awaited<ReturnType<typeof two>>, id: string) => void r.go(id)],
] as const)
  test(`by ${how}: back in the first chat before the second one has opened, the first stays, and its words go to it`, async () => {
    keepIn(disk());
    let hold = "";
    let answer = (): void => undefined;
    const sent: { thread: string; text: string }[] = [];
    const it = await two((d) => ({
      get: (n, i) => (n === "room.thread" && (i as { thread: string }).thread === hold ? new Promise<void>((r) => (answer = r)).then(() => d.get(n, i)) : d.get(n, i)),
      act: (n, i) => (n === "room.send" && sent.push(i as { thread: string; text: string }), d.act(n, i)),
    }));
    const { room, a, b } = it;
    hold = b;
    move(it, b);
    await settle();
    room.input("field", "typed for the second");
    room.key("field", "Enter");
    await settle();
    assert.equal(room.state.notice, "The chat is still opening.");
    assert.deepEqual(sent, []);
    move(it, a);
    await settle();
    answer();
    await settle();
    assert.equal(room.state.view?.thread.id, a);
    assert.equal(room.state.notice, null, "nothing is opening any more");
    room.input("field", "for the first");
    void room.act("send");
    await settle();
    assert.deepEqual(sent.map((s) => [s.thread, s.text]), [[a, "for the first"]]);
    hold = "";
    move(it, b);
    await settle();
    assert.equal(room.state.view?.thread.id, b);
    assert.equal(room.state.draft, "typed for the second");
  });

test("a rename that arrives while another chat is opening does not stop that one from opening", async () => {
  keepIn(disk());
  let renamed = (): void => undefined;
  let answer = (): void => undefined;
  let hold = "";
  const { room, b, go } = await two((d) => ({
    get: (n, i) => {
      if (n === "chatmenu.chat") return Promise.resolve({ threadId: i?.["threadId"], title: "First", members: [] });
      return n === "room.thread" && i?.["thread"] === hold ? new Promise<void>((r) => (answer = r)).then(() => d.get(n, i)) : d.get(n, i);
    },
    act: (n, i) => (n.startsWith("chatmenu.") ? new Promise((r) => (renamed = () => r({ ok: true }))) : d.act(n, i)),
  }));
  await room.act("cmopen");
  await settle();
  await room.act("cmact", { k: "rename" });
  room.input("cmname", "First again");
  room.key("menu", "Enter");
  await settle();
  hold = b;
  void go(b);
  await settle();
  renamed();
  await settle();
  hold = "";
  answer();
  await settle();
  assert.equal(room.state.view?.thread.id, b);
  assert.equal(room.state.gone, false);
});
