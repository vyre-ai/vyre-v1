// An agent's voice in a huddle, with a fake client: the sentences, the floor, the frames the devices get, the cut when a person talks over it, and the characters metered under the request.
// No provider and no socket: talk.speak and the live socket are stood in for by the harness.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { DANA, MAYA, OTTO, SCOUT, THREAD, conformErrors, contractErrors, failure, harness } from "../fixtures/harness.ts";
import { voiceFor } from "../../../lib/speech.ts";

type Hud = { huddleId: string; floor?: string; parties: Array<Record<string, unknown>> };
const view = (r: { huddle: unknown }): Hud => r.huddle as Hud;
const party = (x: Hud, who: string) => x.parties.find((p) => p["who"] === who);

async function room(opts: Parameters<typeof harness>[0] = {}) {
  const w = harness(opts);
  const id = view(await h.start(w.person(DANA), { threadId: THREAD })).huddleId;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  w.clear();
  w.frames.length = 0;
  return { w, id };
}
const kinds = (w: ReturnType<typeof harness>): string[] => w.frames.map((f) => String(f.frame["t"])).filter((t) => t !== "hroster");

test("say: the agent takes the floor, speaks a sentence at a time, and the people in the room get the audio", async () => {
  const { w, id } = await room();
  const r = await h.say(w.agent(OTTO, THREAD), { text: "Morning. Three items, about twelve minutes. First, the clinic list.", idempotencyKey: "req_1" });
  assert.equal(r.sentences, 3);
  assert.equal(r.ms, 3000);
  assert.equal(r.cut, false);
  assert.equal(r.requestId, "req_1");
  assert.deepEqual(w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { requestId: string }).requestId), ["req_1:0", "req_1:1", "req_1:2"]);
  assert.deepEqual(w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { voice: string }).voice), Array(3).fill(voiceFor(OTTO)));
  // each sentence is keyed by its request id and number, so a repeat of one is answered from the first and neither speaks nor meters again
  assert.deepEqual(w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { idempotencyKey: string }).idempotencyKey), ["req_1:0", "req_1:1", "req_1:2"]);
  // the first frame says what is coming, then 30 frames of 100 ms in order, then the end
  assert.equal(kinds(w)[0], "hstart");
  assert.equal(kinds(w).at(-1), "hend");
  const audio = w.frames.filter((f) => f.frame["t"] === "haudio");
  assert.equal(audio.length, 30);
  assert.deepEqual(audio.map((f) => f.frame["seq"]), Array.from({ length: 30 }, (_, i) => i));
  for (const f of w.frames) assert.deepEqual(f.to.sort(), [DANA, MAYA], "people in the room, not the agents");
  assert.equal(w.frames.find((f) => f.frame["t"] === "hend")!.frame["ms"], 3000);
  // the room says who has the floor, until the audio has played
  assert.equal(view(r).floor, OTTO);
  assert.deepEqual(w.names(), ["huddle.speaking"]);
});

test("say: while the audio is still playing, a person who speaks cuts it, and the devices are told to drop what they hold", async () => {
  const { w, id } = await room();
  await h.say(w.agent(OTTO, THREAD), { text: "One sentence.", idempotencyKey: "r1" });
  w.clear();
  w.frames.length = 0;
  const r = view(await h.speaking(w.person(MAYA), { huddleId: id, on: true }));
  assert.equal(r.floor, MAYA);
  assert.equal(w.named("huddle.speaking")[0]!.payload["cutOff"], true);
  assert.deepEqual(kinds(w), ["hcut"]);
});

test("say: after the audio has played, the floor is free and nobody was cut", async () => {
  const { w, id } = await room();
  await h.say(w.agent(OTTO, THREAD), { text: "One sentence.", idempotencyKey: "r1" });
  w.advance(1500);
  const seen = view(await h.get(w.person(DANA), { huddleId: id }));
  assert.equal(seen.floor, undefined);
  assert.equal(party(seen, OTTO)!["speaking"], false);
  w.clear();
  const r = view(await h.speaking(w.person(DANA), { huddleId: id, on: true }));
  assert.equal(r.floor, DANA);
  const evs = w.named("huddle.speaking").map((e) => e.payload);
  assert.equal(evs[0]!["on"], false, "the agent is said to have stopped");
  assert.equal(evs[0]!["cutOff"], undefined, "it finished, it was not cut");
  assert.equal(w.frames.filter((f) => f.frame["t"] === "hcut").length, 0);
  // and the agent may speak again once the person is done
  await h.speaking(w.person(DANA), { huddleId: id, on: false });
  const again = await h.say(w.agent(OTTO, THREAD), { text: "Again.", idempotencyKey: "r2" });
  assert.equal(again.cut, false);
});

test("say: a person who talks over it cuts the voice; what was not yet asked for is never asked for, and what was fetched is metered", async () => {
  const { w, id } = await room();
  // while the second sentence is being made, Maya starts to talk
  w.answers.onSpeak = async (n) => {
    if (n === 2) return h.speaking(w.person(MAYA), { huddleId: id, on: true }).then(() => undefined);
  };
  const r = await h.say(w.agent(OTTO, THREAD), { text: "First one. Second one. Third one.", idempotencyKey: "req_cut" });
  assert.equal(r.cut, true);
  assert.equal(w.calls.filter((c) => c.cap === "talk.speak").length, 2, "the third sentence was never asked for");
  assert.equal(w.frames.filter((f) => f.frame["t"] === "haudio").length, 10, "only the first sentence reached the devices");
  assert.ok(kinds(w).includes("hcut"));
  assert.ok(!kinds(w).includes("hend"));
  const evs = w.named("huddle.speaking").map((e) => e.payload);
  const off = evs.find((e) => e["who"] === OTTO && e["on"] === false)!;
  assert.equal(off["cutOff"], true);
  assert.equal(view(r).floor, MAYA);
  assert.deepEqual(w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { text: string }).text), ["First one.", "Second one."], "both fetched sentences were made, so both are paid for by talk.speak");
});

test("say: each sentence is asked of the voice under its own request id and the chat, which is where its characters are metered", async () => {
  const { w, id } = await room();
  await h.say(w.agent(OTTO, THREAD), { text: "Three items. About twelve minutes.", idempotencyKey: "req_meter" });
  assert.deepEqual(
    w.calls.filter((c) => c.cap === "talk.speak").map((c) => [(c.input as { requestId: string }).requestId, (c.input as { threadId: string }).threadId]),
    [["req_meter:0", THREAD], ["req_meter:1", THREAD]],
  );
  assert.equal(w.calls.filter((c) => c.cap === "engine.spend.record_tool").length, 0, "the room meters nothing itself: talk.speak does, where the characters are known");
});

test("say: when the voice fails, the floor goes back, devices are told to drop it, and the error reaches the agent", async () => {
  const { w, id } = await room();
  w.answers.speak = Object.assign(new Error("down"), { error: { code: "provider.unavailable" } });
  assert.equal(await failure(() => h.say(w.agent(OTTO, THREAD), { text: "Hello there.", idempotencyKey: "req_f" })), "provider.unavailable");
  assert.ok(kinds(w).includes("hcut"));
  const seen = view(await h.get(w.person(DANA), { huddleId: id }));
  assert.equal(seen.floor, undefined);
  assert.equal(party(seen, OTTO)!["speaking"], false);
});

test("say: who may speak, and when", async () => {
  const { w, id } = await room();
  const say = (who: ReturnType<typeof w.agent>, text = "Hello.") => h.say(who, { text, idempotencyKey: `k${Math.random()}` });
  assert.equal(await failure(() => h.say(w.personIn(DANA, THREAD), { text: "Hi", idempotencyKey: "p" })), "validation.precondition_failed:not_agent");
  assert.equal(await failure(() => say(w.agent(SCOUT, THREAD))), "validation.precondition_failed:not_in", "an agent that is not in the huddle");
  assert.equal(await failure(() => say(w.agent(OTTO, THREAD), "   ")), "validation.precondition_failed:nothing_to_say");
  assert.equal(await failure(() => say(w.agent(OTTO, THREAD), "word ".repeat(200))), "validation.precondition_failed:too_long");
  await h.mute(w.agent(OTTO), { huddleId: id, on: true });
  assert.equal(await failure(() => say(w.agent(OTTO, THREAD))), "validation.precondition_failed:muted");
  await h.mute(w.agent(OTTO), { huddleId: id, on: false });
  await h.speaking(w.person(DANA), { huddleId: id, on: true });
  assert.equal(await failure(() => say(w.agent(OTTO, THREAD))), "validation.precondition_failed:floor_held", "an agent never takes the floor from a person");
  assert.equal(w.calls.filter((c) => c.cap === "talk.speak").length, 0);
});

test("say: markdown and links are not read out", async () => {
  const { w, id } = await room();
  await h.say(w.agent(OTTO, THREAD), { text: "**Done.** See [the plan](https://example.com/p) and `x`.", idempotencyKey: "md" });
  const said = w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { text: string }).text);
  assert.deepEqual(said, ["Done.", "See the plan and x."]);
});

test("say: the last person leaving cuts an agent that is speaking and ends the huddle", async () => {
  const { w, id } = await room();
  await h.leave(w.person(MAYA), { huddleId: id });
  await h.say(w.agent(OTTO, THREAD), { text: "Going on.", idempotencyKey: "r" });
  w.frames.length = 0;
  await h.leave(w.person(DANA), { huddleId: id });
  assert.ok(kinds(w).includes("hcut") || w.frames.length === 0, "nobody is left to tell");
  assert.equal(await failure(() => h.say(w.agent(OTTO, THREAD), { text: "Hello.", idempotencyKey: "z" })), "validation.precondition_failed:no_huddle");
});

test("say: answers, events and the frames fit the contract", async () => {
  const { w, id } = await room();
  const r = await h.say(w.agent(OTTO, THREAD), { text: "Fits.", idempotencyKey: "c" });
  assert.deepEqual(contractErrors("huddles.say", "out", JSON.parse(JSON.stringify(r))), []);
  assert.deepEqual(contractErrors("huddles.say", "in", { huddleId: id, text: "Fits.", idempotencyKey: "c" }), []);
  assert.deepEqual(conformErrors(w), []);
});

test("say: past what one huddle may say, or over the Space's month, no voice is made", async () => {
  const { w, id } = await room();
  const long = "A sentence of some length. ".repeat(20).trim(); // under 600 characters
  let reason = "none";
  let said = 0;
  for (let i = 0; i < 40 && reason === "none"; i++) {
    w.advance(30_000);
    reason = await failure(() => h.say(w.agent(OTTO, THREAD), { text: long.slice(0, 540), idempotencyKey: `cap${i}` }));
    if (reason === "none") said++;
  }
  assert.equal(reason, "validation.precondition_failed:speech_cap");
  assert.ok(said >= 20 && said <= 24, `about 12,000 characters, not unlimited (${said} lines)`);

  const two = await room();
  two.w.answers.budget = { limit: 1_000, used: 990 };
  assert.equal(await failure(() => h.say(two.w.agent(OTTO, THREAD), { text: "A line that costs more than ten micros.", idempotencyKey: "b1" })), "validation.precondition_failed:over_budget");
  assert.equal(two.w.calls.filter((c) => c.cap === "talk.speak").length, 0, "the voice was never asked for");
  two.w.answers.budget = { limit: 1_000_000, used: 990 };
  assert.equal((await h.say(two.w.agent(OTTO, THREAD), { text: "Fine.", idempotencyKey: "b2" })).cut, false);
  two.w.answers.budget = new Error("the engine is not running");
  two.w.advance(5_000);
  const before = two.w.calls.filter((c) => c.cap === "talk.speak").length;
  assert.equal(await failure(() => h.say(two.w.agent(OTTO, THREAD), { text: "Still fine?", idempotencyKey: "b3" })), "validation.precondition_failed:budget_unreadable", "an unreadable budget refuses");
  assert.equal(two.w.calls.filter((c) => c.cap === "talk.speak").length, before, "no voice was made");
  assert.ok(two.w.warns.some((x) => x.m === "huddles.say.budget_unreadable"));
  two.w.answers.budget = null;
  assert.equal((await h.say(two.w.agent(OTTO, THREAD), { text: "Back.", idempotencyKey: "b4" })).cut, false, "and speaks again once it can be read");
});

test("talk.speak is keyed: a repeat of one sentence under its key runs once, and the manifest says so", async () => {
  const { readFileSync } = await import("node:fs");
  const reg = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as {
    capabilities: Array<{ name: string; idempotency: string; input: { required?: string[]; properties?: Record<string, unknown> } }>;
  };
  const speak = reg.capabilities.find((c) => c.name === "talk.speak")!;
  assert.equal(speak.idempotency, "key");
  assert.ok("idempotencyKey" in (speak.input.properties ?? {}) && (speak.input.required ?? []).includes("idempotencyKey"));
  const { createIdempotency } = await import("../../../kernel/src/idempotency/index.ts");
  const rows = new Map<string, never>();
  const idem = createIdempotency({ get: (k: string) => rows.get(k) ?? null, put: (k: string, _p: string, _c: string, r: never) => void rows.set(k, r) } as never);
  let spoken = 0;
  const ask = () => idem.once("agt_otto", "talk.speak", "req_9:0", { text: "One." }, async () => ({ audio: "x", n: ++spoken }));
  assert.deepEqual(await ask(), { audio: "x", n: 1 });
  assert.deepEqual(await ask(), { audio: "x", n: 1 }, "the first answer, not a second sentence");
  assert.equal(spoken, 1);
});

test("say: a sentence that was already spoken under its key is neither played, metered nor given back as audio", async () => {
  const { w, id } = await room();
  (w.answers as { repeat: boolean }).repeat = true;
  const r = await h.say(w.agent(OTTO, THREAD), { text: "One sentence. Another one.", idempotencyKey: "again" });
  assert.equal(r.characters, 0, "nothing counted again");
  assert.equal(r.ms, 0, "nothing to play");
  assert.equal(w.frames.filter((f) => f.frame["t"] === "haudio").length, 0, "no audio frame");
  assert.equal(w.calls.filter((c) => c.cap === "engine.spend.record_tool").length, 0, "no second meter");
  void id;
});

test("talk.speak: what idempotency keeps for a repeat holds no audio, and the log row is small", async () => {
  const { withoutAudio } = await import("../../../host/src/invoke.ts");
  const first = { status: "ok", output: { requestId: "r:0", audio: "A".repeat(60_000), format: "pcm_16000", ms: 1000, characters: 18 } };
  const kept = withoutAudio(first) as { output: Record<string, unknown> };
  assert.deepEqual(kept.output, { spoken: true, requestId: "r:0", characters: 18 });
  assert.ok(JSON.stringify(kept).length < 200, "no audio in what is stored");
  const { createIdempotency } = await import("../../../kernel/src/idempotency/index.ts");
  const rows = new Map<string, unknown>();
  const idem = createIdempotency({ get: (k: string) => rows.get(k) ?? null, put: (k: string, _p: string, _c: string, r: unknown) => void rows.set(k, r) } as never);
  const a = await idem.once("agt_otto", "talk.speak", "r:0", { text: "x" }, async () => first, withoutAudio);
  assert.equal((a as typeof first).output.audio?.length, 60_000, "the first caller still gets the audio");
  const b = (await idem.once("agt_otto", "talk.speak", "r:0", { text: "x" }, async () => ({ status: "ok", output: { audio: "never" } }), withoutAudio)) as { output: Record<string, unknown> };
  assert.equal(b.output["audio"], undefined, "a repeat gets no audio");
  assert.equal(b.output["spoken"], true);
  assert.ok(![...rows.values()].some((r) => JSON.stringify(r).includes("AAAA")), "the stored row holds no audio");
});
