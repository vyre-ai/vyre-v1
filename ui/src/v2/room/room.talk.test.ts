// Talking instead of typing in the new chat: the microphone stands where Send does while the box is empty. A fake mic and a fake voice socket; nothing leaves the test.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { createRoom } from "./room.ts";
import { createTestClock } from "../clock.ts";
import { findAll, hasCls } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { TalkSocket } from "../../Composer/talk.ts";

class Voice implements TalkSocket {
  readyState = 0;
  onopen: TalkSocket["onopen"] = null;
  onmessage: TalkSocket["onmessage"] = null;
  onerror: TalkSocket["onerror"] = null;
  onclose: TalkSocket["onclose"] = null;
  send(): void {}
  close(): void {}
  open(): void { this.readyState = 1; this.onopen?.({}); }
  says(text: string): void { this.onmessage?.({ data: JSON.stringify({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: text }] } }) }); }
}

async function boot(o: { voice?: boolean; micRefused?: boolean } = {}) {
  const sample = createSampleData();
  const clock = createTestClock();
  const sockets: Voice[] = [];
  const ended: unknown[] = [];
  let mics = 0;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: (q, i) => (q === "room.talk" ? Promise.resolve(o.voice !== false) : sample.data.get(q, i)),
    act: (a, i) => {
      if (a === "room.talk.session") return Promise.resolve({ sessionId: "s1", provider: "deepgram", url: "wss://voice.test", protocols: [], source: "space", expiresIn: 30 });
      if (a === "room.talk.end") { ended.push(i); return Promise.resolve({ ok: true }); }
      return sample.data.act(a, i);
    },
  };
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {}, speechSocket: () => { const s = new Voice(); sockets.push(s); return s; } };
  const room = createRoom(ctx, () => {}, {
    openMic: async () => {
      if (o.micRefused) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
      mics++;
      return { stop: () => void mics-- };
    },
  });
  await room.ready;
  await settle();
  const buttons = (): string[] => findAll(findAll(room.tree(), (v: VNode) => hasCls(v, "rm-comp"))[0] as VNode, (v) => v.tag === "button").map((b) => String(b.attrs?.["aria-label"]));
  /** A press on the mic, up to the moment the voice service answers. */
  const listen = async (): Promise<Voice> => {
    room.talk.press();
    await settle();
    const s = sockets.at(-1) as Voice;
    s.open();
    return s;
  };
  const sent = (): { text: string }[] => sample.log.filter((l) => l.a === "room.send").map((l) => l.input as { text: string });
  return { room, clock, sockets, ended, buttons, listen, sent, mics: () => mics };
}

test("with no voice set up there is no microphone", async () => {
  const { buttons } = await boot({ voice: false });
  assert.equal(buttons().at(-1), "Send");
  assert.equal(buttons().includes("Talk"), false);
});

test("the microphone stands where Send does while the box is empty, and Send takes its place when you type", async () => {
  const { room, buttons } = await boot();
  assert.equal(buttons().at(-1), "Talk");
  assert.equal(buttons().includes("Send"), false);
  room.input("field", "Hello");
  assert.equal(buttons().at(-1), "Send");
  assert.equal(buttons().includes("Talk"), false);
});

test("what is said lands in the box and nothing is sent by itself", async () => {
  const { room, listen, buttons, sent, ended, mics } = await boot();
  const voice = await listen();
  voice.says("Ship it");
  voice.says("on Friday");
  assert.equal(room.state.draft, "Ship it on Friday");
  assert.equal(buttons().at(-1), "Stop listening");
  room.talk.press();
  voice.onclose?.({});
  assert.equal(buttons().at(-1), "Send");
  assert.equal(mics(), 0);
  assert.equal(sent().length, 0);
  assert.deepEqual(ended, [{ sessionId: "s1" }], "the minutes are closed, so they are counted");
});

test("held and let go, the microphone stops on release; a short press keeps listening", async () => {
  const { room, clock, sockets, mics } = await boot();
  room.talk.down();
  await settle();
  sockets[0]?.open();
  room.talk.up();
  assert.equal(mics(), 1, "a short press");
  room.talk.down();
  assert.equal(mics(), 0, "the second press stops");
  room.talk.up();
  sockets[0]?.onclose?.({});
  room.talk.down();
  await settle();
  clock.advance(600);
  room.talk.up();
  assert.equal(mics(), 0, "held, then let go");
});

test("Enter while it listens sends what was heard and stops the microphone", async () => {
  const { room, listen, sent, mics } = await boot();
  const voice = await listen();
  voice.says("Call them back");
  room.key("field", "Enter");
  await settle();
  assert.deepEqual(sent().map((s) => s.text), ["Call them back"]);
  assert.equal(mics(), 0);
  voice.says("too late");
  assert.equal(room.state.draft, "");
});

test("typing while it listens keeps the typed words, and Escape takes back only what was said after them", async () => {
  const { room, listen, mics } = await boot();
  const voice = await listen();
  voice.says("Send the offer");
  room.input("field", "Send the offer today.");
  voice.says("And the price list");
  assert.equal(room.state.draft, "Send the offer today. And the price list");
  assert.equal(room.key("field", "Escape"), true);
  assert.equal(room.state.draft, "Send the offer today.");
  assert.equal(mics(), 0);
});

test("opening another chat stops the microphone and the words stay with their own chat", async () => {
  const { room, listen, mics } = await boot();
  const first = room.state.view?.thread.id as string;
  const voice = await listen();
  voice.says("For this chat only");
  const other = room.state.threads.find((t) => t.id !== first)?.id as string;
  await room.act("thread", { id: other });
  await settle();
  assert.equal(mics(), 0);
  voice.says("more");
  assert.equal(room.state.draft, "");
  await room.act("thread", { id: first });
  await settle();
  assert.equal(room.state.draft, "For this chat only");
});

test("a blocked microphone says what to do, and the box is left alone", async () => {
  const { room, buttons } = await boot({ micRefused: true });
  room.talk.press();
  await settle();
  assert.match(String(room.state.notice), /blocked the microphone/);
  assert.equal(room.state.draft, "");
  assert.equal(buttons().at(-1), "Talk");
});
