// What an agent is given before it answers: the post or reply that matches, alone, at most three, out of every post it may read.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, harness, ME } from "../fixtures/harness.ts";

const ASK = "why does the printer in the office jam on envelopes";
const everyone = { place: "everyone" };
const world = () => harness();
type World = ReturnType<typeof world>;

const post = async (w: World, body: string, over: Record<string, unknown> = everyone) => {
  w.advance(1);
  return (await w.call("forum.post", { body, ...over })).post.postId as string;
};
const given = async (w: World, match: string, more: Record<string, unknown> = {}, who?: string) =>
  ((await w.call("forum.feed", { match, ...more }, who)).posts as { postId: string }[]).map((p) => p.postId);

test("an answer that is in a reply is the one given", async () => {
  const w = world();
  const q = await post(w, "Question about the office printer");
  w.advance(1); // a reply comes later: two posts of one instant have no newer one
  const a = (await w.call("forum.reply", { postId: q, body: "The printer jams on envelopes: use the side tray" }, ALINA)).post.postId;
  assert.deepEqual(await given(w, ASK), [a]);
});

test("at most three, only what matches, and never one already given", async () => {
  const w = world();
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) ids.push(await post(w, "office printer envelopes"));
  await post(w, "who left the kettle on");
  assert.deepEqual(await given(w, ASK), [ids[3], ids[2], ids[1]], "newest first");
  assert.deepEqual(await given(w, ASK, { except: ids.slice(1) }), [ids[0]]);
});

test("an old post is found under any number of newer ones", async () => {
  const w = world();
  const old = await post(w, "The office printer jams on envelopes");
  for (let i = 0; i < 80; i++) await post(w, `Unrelated note number ${i}`);
  assert.deepEqual(await given(w, ASK), [old]);
});

test("a match never gives a post the caller may not read", async () => {
  const w = world();
  await post(w, "The office printer jams on envelopes", { place: "me" });
  assert.deepEqual(await given(w, ASK, {}, ALINA), []);
  assert.equal((await given(w, ASK, {}, ME)).length, 1);
});

test("Thai words keep their vowel and tone marks, so a post in Thai is found", async () => {
  const w = world();
  const p = await post(w, "เครื่องพิมพ์ ติดขัด เมื่อใส่ ซองจดหมาย");
  assert.deepEqual(await given(w, "ทำไม เครื่องพิมพ์ ติดขัด"), [p]);
});

test("one shared word is not enough, and signs in a message are only text", async () => {
  const w = world();
  await post(w, "The office printer jams on envelopes");
  assert.deepEqual(await given(w, 'printer" OR body:* NEAR( kettle'), []);
});
