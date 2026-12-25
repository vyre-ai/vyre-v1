// Read aloud and the microphone in one chat: only one of the two at a time. A fake speaker, mic and voice socket; nothing leaves the test.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { createRoom } from "./room.ts";
import { createTestClock } from "../clock.ts";
import { findAll } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { TalkSocket } from "../../Composer/talk.ts";
import { toBase64 } from "../../../../lib/speech.ts";

async function boot() {
  const sample = createSampleData();
  const clock = createTestClock();
  let playing = 0, cuts = 0, mics = 0;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: (q, i) => (q === "room.speaks" || q === "room.talk" ? Promise.resolve(true) : sample.data.get(q, i)),
    act: (a, i) => {
      if (a === "room.read_aloud") return Promise.resolve({ part: 0, parts: 1, audio: toBase64(new Uint8Array(3200)), cut: false });
      if (a === "room.talk.session") return Promise.resolve({ sessionId: "s1", provider: "deepgram", url: "wss://voice.test", protocols: [], source: "space", expiresIn: 30 });
      if (a === "room.talk.end") return Promise.resolve({ ok: true });
      return sample.data.act(a, i);
    },
  };
  const socket: TalkSocket = { readyState: 0, onopen: null, onmessage: null, onerror: null, onclose: null, send() {}, close() {} };
  const ctx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {}, speechSocket: () => socket } as unknown as SurfaceCtx;
  const room = createRoom(ctx, () => {}, { openMic: async () => { mics++; return { stop: () => void mics-- }; } }, () => ({ play: () => void playing++, cut: () => void (cuts++, (playing = 0)), playing: () => playing, close: async () => {} }));
  await room.ready;
  await settle();
  const b = (label: string): VNode[] => findAll(room.tree(), (v: VNode) => v.tag === "button" && v.attrs?.["aria-label"] === label);
  const reads = async (): Promise<void> => {
    const first = b("Read aloud")[0] as VNode;
    void room.act(first.act as string, first.data ?? {});
    await settle();
  };
  return { room, socket, b, reads, playing: () => playing, cuts: () => cuts, mics: () => mics };
}

test("pressing the microphone stops what is being read aloud", async () => {
  const { room, b, reads, playing, cuts, mics } = await boot();
  await reads();
  assert.equal(b("Stop reading").length, 1);
  assert.ok(playing() > 0, "sound is playing");
  room.talk.press();
  await settle();
  assert.equal(mics(), 1, "it listens");
  assert.equal(b("Stop reading").length, 0);
  assert.equal(playing(), 0);
  assert.equal(cuts(), 1);
});

test("pressing Read aloud closes the microphone and keeps the words already said", async () => {
  const { room, socket, b, reads, playing, mics } = await boot();
  room.talk.press();
  await settle();
  socket.readyState = 1;
  socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: "Call them back" }] } }) });
  assert.equal(room.state.draft, "Call them back");
  await reads();
  assert.equal(mics(), 0, "it no longer listens");
  assert.equal(b("Stop reading").length, 1, "it reads");
  assert.ok(playing() > 0, "sound is playing");
  assert.equal(room.state.draft, "Call them back");
});
