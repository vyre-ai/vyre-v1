// The microphone in a huddle with a fake speech socket in ElevenLabs' shape: no network, no real clock.
import test from "node:test";
import assert from "node:assert/strict";
import { createEars } from "./ears.ts";
import type { TalkSocket } from "../../Composer/talk.ts";

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

async function rig() {
  const said: string[] = [], deaf: string[] = [], ended: string[] = [], sent: string[] = [];
  let interrupts = 0;
  let mic: (pcm: ArrayBuffer, level: number) => void = () => undefined;
  const socket: TalkSocket = { readyState: 1, onopen: null, onmessage: null, onerror: null, onclose: null, send: (d) => void sent.push(String(d)), close: () => undefined };
  const ears = createEars({
    session: async () => ({ provider: "elevenlabs", url: "wss://stub", protocols: [], source: "space", expiresIn: 900, sessionId: "s1" }),
    openMic: async (on) => { mic = on; return { stop: () => undefined }; },
    openSocket: () => socket,
    online: () => true, now: () => 0, later: () => undefined, shell: "web",
    said: (t) => said.push(t), interrupting: () => void interrupts++, deaf: (l) => deaf.push(l), ended: (i) => ended.push(i),
  });
  await tick();
  socket.onopen!(null);
  const hear = (kind: "partial_transcript" | "committed_transcript", text: string): void => socket.onmessage!({ data: JSON.stringify({ message_type: kind, text }) });
  return { ears, hear, said, deaf, ended, sent, interrupts: () => interrupts, mic: () => mic };
}

test("each finished sentence is handed on once; a noise is not; real words interrupt once a sentence", async () => {
  const r = await rig();
  r.hear("partial_transcript", "mm");
  r.hear("committed_transcript", "Mm.");
  assert.equal(r.interrupts(), 0);
  r.hear("partial_transcript", "what about");
  r.hear("partial_transcript", "what about Friday");
  r.hear("committed_transcript", "What about Friday?");
  r.hear("committed_transcript", "Yes.");
  assert.equal(r.interrupts(), 1);
  assert.deepEqual(r.said, ["What about Friday?", "Yes."]);
  r.ears.stop();
  assert.deepEqual(r.ended, ["s1"]);
});

test("muted, nothing is heard, sent as sound or posted", async () => {
  const r = await rig();
  r.ears.setMuted(true);
  r.mic()(new Int16Array([9000, 9000]).buffer, 0.9);
  r.hear("partial_transcript", "stop it now");
  r.hear("committed_transcript", "Stop it now.");
  assert.equal(r.interrupts(), 0);
  assert.deepEqual(r.said, []);
  const audio = JSON.parse(r.sent.at(-1)!) as { audio_base_64: string };
  assert.match(audio.audio_base_64, /^A+=*$/, "silence goes up");
});

test("with no voice key the person is told why nobody hears them, though the screen's data layer wraps the refusal", async () => {
  const deaf: string[] = [];
  createEars({
    session: async () => { throw new Error("Talk needs a key.", { cause: { details: { reason: "no_key" } } }); },
    openMic: async () => ({ stop: () => undefined }),
    openSocket: () => { throw new Error("no socket without a session"); },
    online: () => true, now: () => 0, later: () => undefined, shell: "web",
    said: () => undefined, interrupting: () => undefined, deaf: (l) => deaf.push(l), ended: () => undefined,
  });
  await tick();
  assert.equal(deaf.length, 1);
  assert.match(deaf[0]!, /voice key/);
});
