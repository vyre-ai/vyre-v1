// On a weak line words sent from a phone stay in the chat as "Sending", and go out again with the same key after a reload.
import assert from "node:assert/strict";
import test from "node:test";
import { keepIn } from "../outbox.ts";
import type { SurfaceCtx } from "../surface.ts";
import { catchUp, sendWords } from "./send.ts";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const thread = { project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Chat", who: [] }, messages: [] } as unknown as Thread;
const people = { me: "usr_a", names: {} };

test("kept and shown while the server has not answered, sent again with the same key, then gone", async () => {
  keepIn(disk());
  const sent: { thread: string; text: string; key: string }[] = [];
  let answers = false;
  const act = (_n: string, i: unknown) => (sent.push(i as (typeof sent)[number]), answers ? Promise.resolve({ ok: true }) : new Promise(() => undefined));
  let now = 1000;
  const ctx = { id: "c:th1", now: () => now, data: { act } } as unknown as SurfaceCtx;
  const h = { ctx: () => ctx, view: () => "thread", failed: () => assert.fail("nothing failed"), me: () => "usr_a" };
  const kept = disk();
  keepIn(kept);
  void sendWords(h, "Call them on Monday");
  assert.match(viewThread(thread, {}, "", people), /Call them on Monday<\/div><div class="ms-m" role="status">Sending/);
  assert.doesNotMatch(viewThread(thread, {}, "", { me: "usr_b", names: {} }), /Call them on Monday/);

  keepIn(kept); // the page is loaded again: nothing is on its way any more
  answers = true;
  assert.equal(catchUp(h), "");
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.deepEqual({ ...sent[1] }, { thread: "c:th1", text: "Call them on Monday", key: sent[0]!.key });
  assert.doesNotMatch(viewThread(thread, {}, "", people), /Sending/);
});

test("words that waited more than ten minutes are not sent by themselves: they come back to the box", () => {
  const kept = disk();
  kept.setItem("vyre.unsent", JSON.stringify([{ key: "k", me: "usr_a", thread: "th1", text: "Old news", at: 0 }]));
  keepIn(kept);
  const ctx = { id: "c:th1", now: () => 11 * 60_000, data: { act: () => assert.fail("it was sent") } } as unknown as SurfaceCtx;
  assert.equal(catchUp({ ctx: () => ctx, view: () => "thread", failed: () => undefined, me: () => "usr_a" }), "Old news");
});

test("a phone browser that cannot keep it hands the words back to the box until the server has them", async () => {
  keepIn(null);
  let answer = (): void => undefined;
  let posts = 0;
  const act = () => (posts++, new Promise<void>((r) => (answer = r)));
  const ctx = { id: "c:th1", now: () => 1000, data: { act } } as unknown as SurfaceCtx;
  const box: string[] = [];
  const h = { ctx: () => ctx, view: () => "thread", failed: () => assert.fail("nothing failed"), me: () => "usr_a", unkept: (t: string) => void box.push(`in:${t}`), arrived: (t: string) => void box.push(`out:${t}`) };
  void sendWords(h, "Call them");
  void sendWords(h, "Call them");
  assert.equal(posts, 1);
  assert.deepEqual(box, ["in:Call them", "in:Call them"]);
  answer();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.deepEqual(box.at(-1), "out:Call them");
});

test('words written on Home with no line are still in the box after the app is opened again', async () => {
  const kept = disk();
  keepIn(kept);
  const data = { get: async () => { throw new Error('offline'); }, act: () => assert.fail('nothing can be sent') };
  const ctx = { id: undefined, now: () => 1000, data } as unknown as SurfaceCtx;
  const h = { ctx: () => ctx, view: () => 'home', failed: () => undefined, me: () => 'usr_a' };
  await sendWords(h, 'Call them on Monday');
  keepIn(kept);
  assert.equal(catchUp(h), 'Call them on Monday');
});

const said = { sent: true, reason: "", agentId: "a", name: "Mira", threadId: "th1" };
const home = (kept: ReturnType<typeof disk>, act: (n: string, i: unknown) => Promise<unknown>): SurfaceCtx => {
  const answers: Record<string, unknown> = { "phone.accounts": { count: 1 }, "phone.assistant": { agentId: "a" } };
  keepIn(kept);
  return { now: () => 1000, data: { get: async (q: string) => answers[q], act }, onOpen: () => undefined } as unknown as SurfaceCtx;
};

test("words from Home whose answer got lost are one message when sent again from the chat, and Home lets them go", async () => {
  const keys: string[] = [];
  let lost = true;
  const ctx = home(disk(), async (n, i) => {
    if (n === "phone.chatMain") return { threadId: "th1" };
    keys.push((i as { key: string }).key);
    if (lost) throw new Error("no answer");
    return n === "phone.homeSay" ? said : { ok: true };
  });
  const h = { ctx: () => ctx, view: () => "home", failed: () => undefined, me: () => "usr_a" };
  await sendWords(h, "Call them");
  assert.equal(catchUp(h), "Call them");
  lost = false;
  const chat = { ...ctx, id: "c:th1" } as SurfaceCtx;
  await sendWords({ ...h, ctx: () => chat, view: () => "thread" }, "Call them");
  assert.equal(keys.length, 2);
  assert.equal(keys[1], keys[0]);
  assert.equal(catchUp(h), "");
});

test("something else sent from Home leaves the words waiting in the chat where they are", async () => {
  const kept = disk();
  kept.setItem("vyre.unsent", JSON.stringify([{ key: "k", me: "usr_a", thread: "th1", text: "Still waiting", at: 1000, held: true }]));
  const ctx = home(kept, async (n) => (n === "phone.chatMain" ? { threadId: "th1" } : n === "phone.homeSay" ? said : { ok: true }));
  await sendWords({ ctx: () => ctx, view: () => "home", failed: () => assert.fail("nothing failed"), me: () => "usr_a" }, "Another thing");
  const chat = { ...ctx, id: "c:th1" } as SurfaceCtx;
  assert.equal(catchUp({ ctx: () => chat, view: () => "thread", failed: () => undefined, me: () => "usr_a" }), "Still waiting");
});
