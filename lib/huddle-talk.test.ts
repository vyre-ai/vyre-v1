import test from "node:test";
import assert from "node:assert/strict";
import { addressed, isInterruption } from "./huddle-talk.ts";
import { SPEECH_VOICES, headline, voiceFor, voicesFor } from "./speech.ts";

test("a name is spoken to, or only spoken about", () => {
  for (const t of ["Sage, the reply rate?", "hey Sage can you look", "What do you think, Sage?", "Can you check that Sage?"]) assert.equal(addressed(t, "Sage Lee"), true, t);
  for (const t of ["I asked Sage yesterday.", "The message is in Sage's file", "Sagebrush, then"]) assert.equal(addressed(t, "Sage Lee"), false, t);
});

test("a cough or a yeah does not stop an agent; real words do", () => {
  for (const t of ["", "mm", "yeah okay", "right", "Friday"]) assert.equal(isInterruption(t), false, t);
  for (const t of ["stop", "wait", "no the other", "what about Friday"]) assert.equal(isInterruption(t), true, t);
});

test("no two agents share a voice until all are taken, and a chosen voice is kept", () => {
  const ids = Array.from({ length: SPEECH_VOICES.length }, (_, i) => ({ id: `agt_${i}` }));
  assert.equal(new Set(voicesFor(ids).values()).size, SPEECH_VOICES.length);
  const chosen = SPEECH_VOICES.find((v) => v.id !== voiceFor("agt_0"))!.id;
  assert.equal(voicesFor([{ id: "agt_0" }, { id: "agt_1", voice: chosen }]).get("agt_1"), chosen);
  assert.notEqual(voicesFor([{ id: "agt_0" }, { id: "agt_1", voice: voiceFor("agt_0") }]).get("agt_0"), voiceFor("agt_0"));
});

test("headline reads whole sentences from the start and leaves the rest on screen", () => {
  assert.equal(headline("One. Two. Three. Four."), "One. Two. Three.");
  assert.equal(headline("```code```"), "");
});

test("talking about an agent does not call it", () => {
  for (const t of ["Dex said that yesterday, Noah", "Dex did that last week.", "Dex is the one who sent it", "Dex has the file", "And Dex wrote the draft"]) assert.equal(addressed(t, "Dex"), false, t);
  for (const t of ["Dex", "Dex, what did you say?", "Dex can you look", "Dex what is the reply rate", "hey Dex", "Dex send it to me", "Dex is that right", "ok Dex please check", "Dex, speak up please", "Dex are you there"]) assert.equal(addressed(t, "Dex"), true, t);
});

test("speech without commas still calls, and a name in passing does not", () => {
  for (const t of ["Dex should we ship", "Scout I need the reply rate", "Dex whats the status", "Dex can we start", "Dex is there anything new", "Thanks all. Dex, can you take it"]) assert.equal(addressed(t, t.startsWith("Scout") ? "Scout" : "Dex"), true, t);
  for (const t of ["Dex was there yesterday", "Dex is there already", "I asked Dex, and they said no", "I like Dex, but it is slow", "We told Noah, Dex, and Mia"]) assert.equal(addressed(t, "Dex"), false, t);
});
