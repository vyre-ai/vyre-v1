// What an agent says aloud: the sentences, the voice it keeps, and the audio cut into frames.
import test from "node:test";
import assert from "node:assert/strict";
import {
  SPEECH_FRAME_BYTES,
  SPEECH_VOICES,
  frames,
  fromBase64,
  pcmMs,
  sentences,
  speakable,
  toBase64,
  voiceFor,
} from "../speech.ts";

test("speakable: no markdown, links or code are read out; the words stay", () => {
  assert.equal(speakable("**Done.** See [the plan](https://example.com/p) and `x` now."), "Done. See the plan and x now.");
  assert.equal(speakable("Look:\n```js\nconst a = 1\n```\nThat is it."), "Look: That is it.");
  assert.equal(speakable("- one\n- two"), "one two");
  assert.equal(speakable("Go to https://example.com/very/long now"), "Go to now");
});

test("sentences: split at the end of a sentence, nothing dropped, a long one cut at a comma or a space", () => {
  assert.deepEqual(sentences("Morning. Three items today! Ready?"), ["Morning.", "Three items today!", "Ready?"]);
  assert.deepEqual(sentences("   "), []);
  const long = `${"word ".repeat(80).trim()}.`;
  const parts = sentences(long, 100);
  assert.ok(parts.length > 3);
  assert.ok(parts.every((p) => p.length <= 100));
  assert.equal(parts.join(" "), long, "cut only at spaces, so joining gives the text back");
  assert.deepEqual(sentences("One, two, three, four, five, six, seven, eight, nine, ten.", 30).length > 1, true);
  assert.equal(sentences("x".repeat(250), 100).join("").length, 250, "an unbroken run is cut at the limit, never lost");
});

test("voiceFor: an agent keeps one voice for good, from the list", () => {
  assert.equal(voiceFor("agt_otto"), voiceFor("agt_otto"));
  assert.ok(SPEECH_VOICES.some((v) => v.id === voiceFor("agt_otto")));
  assert.ok(new Set(["agt_a", "agt_b", "agt_c", "agt_d", "agt_e", "agt_f", "agt_g"].map(voiceFor)).size > 1, "different agents do not all get one voice");
});

test("pcmMs and frames: 100 ms frames of whole samples, the last one shorter", () => {
  assert.equal(pcmMs(32_000), 1000);
  assert.equal(SPEECH_FRAME_BYTES, 3200);
  const pcm = new Uint8Array(32_000 + 500);
  const fs = frames(pcm);
  assert.equal(fs.length, 11);
  assert.equal(fs.reduce((n, f) => n + f.length, 0), pcm.length);
  assert.ok(fs.every((f) => f.length % 2 === 0));
  assert.deepEqual(frames(new Uint8Array(0)), []);
});

test("base64 round trip, for a frame as it crosses the socket", () => {
  const b = new Uint8Array(3200).map((_, i) => i % 251);
  assert.deepEqual(fromBase64(toBase64(b)), b);
  assert.equal(toBase64(b).length, 4268);
});
