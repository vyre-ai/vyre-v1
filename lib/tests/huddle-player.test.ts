// An agent's voice on a device: frames scheduled back to back, stopped at once on a cut, and the next request plays. A fake audio clock, no browser.
import test from "node:test";
import assert from "node:assert/strict";
import { createVoicePlayer, VOICE_LEAD_S } from "../huddle-player.ts";
import type { AudioContextLike, SourceLike } from "../huddle-player.ts";
import { toBase64 } from "../speech.ts";

function clock() {
  const sources: Array<SourceLike & { at?: number; stopped?: boolean; samples?: Float32Array }> = [];
  const ctx: AudioContextLike & { currentTime: number } = {
    currentTime: 10,
    destination: {},
    createBuffer: (_c, length, rate) => {
      const data = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => data };
    },
    createBufferSource: () => {
      const s: SourceLike & { at?: number; stopped?: boolean; samples?: Float32Array } = {
        buffer: null,
        connect() {},
        start(at) {
          s.at = at;
          s.samples = (s.buffer as { getChannelData(n: number): Float32Array }).getChannelData(0);
        },
        stop() {
          s.stopped = true;
        },
        onended: null,
      };
      sources.push(s);
      return s;
    },
  };
  return { ctx, sources };
}
const pcm = (n: number, v = 16384): string => {
  const s = new Int16Array(n).fill(v);
  return toBase64(new Uint8Array(s.buffer));
};

test("frames play back to back after a short lead, and the samples are the audio", () => {
  const { ctx, sources } = clock();
  const spoke: Array<string | null> = [];
  const p = createVoicePlayer(ctx, { onSpeaking: (w) => spoke.push(w) });
  p.frame({ t: "hstart", requestId: "r1", who: "agt_otto" });
  for (let i = 0; i < 3; i++) p.frame({ t: "haudio", requestId: "r1", seq: i, pcm: pcm(1600) }); // 100 ms each
  assert.deepEqual(sources.map((s) => Number(s.at!.toFixed(3))), [10 + VOICE_LEAD_S, 10 + VOICE_LEAD_S + 0.1, 10 + VOICE_LEAD_S + 0.2].map((x) => Number(x.toFixed(3))));
  assert.ok(Math.abs(sources[0]!.samples![0]! - 0.5) < 0.001, "16384 of 32768 is half scale");
  assert.equal(p.queued(), 3);
  assert.ok(Math.abs(p.remaining() - (VOICE_LEAD_S + 0.3)) < 0.001);
  assert.deepEqual(spoke, ["agt_otto"]);
  p.frame({ t: "hend", requestId: "r1", ms: 300 });
  for (const s of sources) s.onended?.();
  assert.deepEqual(spoke, ["agt_otto", null], "it is said to have stopped when the last frame has played out");
});

test("a cut stops what is scheduled and drops what is still on its way; the next request plays", () => {
  const { ctx, sources } = clock();
  const p = createVoicePlayer(ctx);
  p.frame({ t: "hstart", requestId: "r1", who: "agt_otto" });
  p.frame({ t: "haudio", requestId: "r1", seq: 0, pcm: pcm(1600) });
  p.frame({ t: "haudio", requestId: "r1", seq: 1, pcm: pcm(1600) });
  p.frame({ t: "hcut", who: "agt_otto" });
  assert.ok(sources.every((s) => s.stopped === true));
  assert.equal(p.queued(), 0);
  assert.equal(p.speaker(), null);
  p.frame({ t: "haudio", requestId: "r1", seq: 2, pcm: pcm(1600) }); // a late frame of the cut request
  assert.equal(sources.length, 2, "nothing more was scheduled");
  p.frame({ t: "hstart", requestId: "r2", who: "agt_otto" });
  p.frame({ t: "haudio", requestId: "r2", seq: 0, pcm: pcm(1600) });
  assert.equal(sources.length, 3);
  assert.equal(sources[2]!.stopped, undefined);
  assert.equal(p.speaker(), "agt_otto");
});

test("frames of a request that never started, and frames that are not the player's, are ignored", () => {
  const { ctx, sources } = clock();
  const p = createVoicePlayer(ctx);
  p.frame({ t: "haudio", requestId: "ghost", seq: 0, pcm: pcm(1600) });
  p.frame({ t: "hroster" });
  p.frame({ t: "hsig" });
  p.frame({ t: "haudio", requestId: "ghost", seq: 1, pcm: "" });
  assert.equal(sources.length, 0);
});
