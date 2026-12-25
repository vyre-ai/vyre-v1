// Talk's rules with a fake Vault and host: what covers a person (own key, then the Space key, then nothing), who may set what, and that a key goes nowhere but the Vault.
import test from "node:test";
import assert from "node:assert/strict";
import { fail } from "../../../host/src/routes/errors.ts";
import * as h from "../handlers/index.ts";
import { KEY, agent, person, world } from "../fixtures/harness.ts";
import type { TalkCtx } from "../projections.ts";

const fields = (value = KEY) => [{ key: "api_key", value, secret: true }];
const refusal = (e: unknown): { code?: string; reason?: string; message?: string } => {
  const x = (e as { error: { code: string; details?: { reason?: string }; message: string } }).error;
  return { code: x.code, reason: x.details?.reason as string, message: x.message };
};
const reason = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return "no refusal";
  } catch (e) {
    return refusal(e).reason ?? refusal(e).code;
  }
};
const connect = (ctx: TalkCtx, id = "k1") =>
  h.connect(ctx, { provider: "deepgram", fields: fields(), idempotencyKey: id });
const spaceConnect = (ctx: TalkCtx, id = "s1") =>
  h.spaceConnect(ctx, { provider: "deepgram", fields: fields(), idempotencyKey: id });

test("what covers a person: nothing, then the Space key, then their own key, which wins; turning the Space off leaves own keys working", async () => {
  const w = world({ admins: ["usr_admin"] });
  const mia = w.as(person("usr_mia"));
  const admin = w.as(person("usr_admin"));
  assert.equal((await h.status(mia, {})).source, "none");
  assert.equal((await h.status(mia, {})).speaks, false, "no ElevenLabs key: no agent voice");
  assert.equal(await reason(h.session(mia, {})), "no_key");

  await spaceConnect(admin);
  assert.equal((await h.status(mia, {})).source, "space");
  const viaSpace = await h.session(mia, {});
  assert.equal(viaSpace.source, "space");
  assert.equal(w.minted.at(-1)!.asker, undefined, "a Space key opens with no asker: Shared only");
  assert.equal(
    w.calls.filter((c) => c.cap === "vault.use" && c.by === "usr_mia").length,
    0,
    "a member gets no Use on the Space item",
  );

  await connect(mia);
  assert.equal((await h.status(mia, {})).source, "own");
  const viaOwn = await h.session(mia, {});
  assert.equal(viaOwn.source, "own");
  assert.equal(w.minted.at(-1)!.asker, "usr_mia");

  await h.spaceConfigure(admin, { on: false });
  assert.equal((await h.session(mia, {})).source, "own", "her own key does not care that the Space turned off");
  const noah = w.as(person("usr_noah"));
  assert.equal((await h.status(noah, {})).source, "none");
  assert.equal((await h.status(noah, {})).spaceOn, false);
  assert.equal(
    await reason(h.session(noah, {})),
    "no_key",
    "off means the first-press sheet again for anyone with no key of their own",
  );
  assert.equal(
    w.items.some((i) => i.name === "Deepgram for this Space"),
    true,
    "turning off keeps the key",
  );

  await h.spaceConfigure(admin, { on: true });
  assert.equal((await h.session(noah, {})).source, "space");
});

test("the Space key is Restricted before a value can be read, and a member's session never names it or returns it", async () => {
  const w = world({ admins: ["usr_admin"] });
  await spaceConnect(w.as(person("usr_admin")));
  const item = w.items.find((i) => i.scope === "shared")!;
  assert.equal(item.label, "restricted");
  const order = w.calls.map((c) => c.cap);
  assert.ok(
    order.indexOf("access.labels.set") < order.indexOf("vault.item.put"),
    "the folder is labelled before the value goes in",
  );
  const out = await h.session(w.as(person("usr_mia")), {});
  assert.ok(!JSON.stringify(out).includes(KEY));
  assert.ok(!JSON.stringify(out).includes(item.handle));
  assert.deepEqual(out.protocols, ["bearer", "jwt.short.lived"]);
  assert.ok(out.url.startsWith("wss://api.deepgram.com/v1/listen?"));
  assert.ok(!out.url.includes("jwt.short.lived"), "the token is not in an address that could be logged");
});

test("a key goes to the check and the Vault and nowhere else: no event, log, row or output holds it, and a failed key is never stored", async () => {
  const w = world({ admins: ["usr_admin"] });
  const mia = w.as(person("usr_mia"));
  w.answers.check = fail("provider.auth_failed", "0".repeat(32), { message: "Deepgram did not accept that key." });
  await assert.rejects(() => connect(mia, "bad"));
  assert.equal(w.items.length, 0);
  assert.equal(w.calls.filter((c) => c.cap === "vault.item.put").length, 0);
  w.answers.check = null;
  const out = await connect(mia, "good");
  assert.equal(w.items[0]!.value, KEY);
  assert.equal(w.items[0]!.scope, "mine");
  const around = JSON.stringify([
    out,
    w.events,
    w.logs,
    [...w.db.rows.get("talk_prefs")!.values()],
    [...w.db.rows.get("talk_space")!.values()],
  ]);
  assert.ok(!around.includes(KEY));
});

test("replacing a key keeps the one item; removing it brings back what covers everyone else", async () => {
  const w = world({ admins: ["usr_admin"] });
  const mia = w.as(person("usr_mia"));
  const admin = w.as(person("usr_admin"));
  await spaceConnect(admin);
  await connect(mia, "first");
  await h.connect(mia, { provider: "deepgram", fields: fields("dg_second_key"), idempotencyKey: "second" });
  assert.equal(w.items.filter((i) => i.scope === "mine").length, 1);
  assert.equal(w.items.find((i) => i.scope === "mine")!.value, "dg_second_key");
  assert.equal((await h.disconnect(mia, {})).source, "space");
  await h.spaceDisconnect(admin, {});
  assert.equal(w.items.length, 0);
  assert.equal((await h.status(mia, {})).source, "none");
});

test("agents: they change a person's own choices for that person, never add a key, never open a session", async () => {
  const w = world();
  const helper = w.as(agent("agt_assistant"), { actingFor: "usr_mia" });
  const out = await h.configure(helper, { language: "es" });
  assert.equal(out.language, "es");
  assert.equal((await h.status(w.as(person("usr_mia")), {})).language, "es", "the person's own row changed");
  await assert.rejects(
    () => connect(helper),
    (e) => refusal(e).code === "permission.no_grant",
  );
  await assert.rejects(
    () => spaceConnect(helper),
    (e) => refusal(e).code === "permission.no_grant",
  );
  await assert.rejects(
    () => h.session(helper, {}),
    (e) => refusal(e).code === "permission.no_grant",
  );
  await assert.rejects(
    () => h.status(w.as(agent("agt_alone")), {}),
    (e) => refusal(e).code === "auth.unauthenticated",
  );
});

test("an agent asks for a key by posting the card, naming no value, in the chat it is in", async () => {
  const w = world();
  const helper = w.as(agent("agt_assistant"), { actingFor: "usr_mia", thread: "thr_1" });
  await h.askKey(helper, { scope: "space" });
  const post = w.calls.find((c) => c.cap === "chat.post")!.input as {
    threadId: string;
    blocks: { type: string; data: unknown }[];
  };
  assert.equal(post.threadId, "thr_1");
  assert.deepEqual(post.blocks[0], { type: "talk_key", v: 1, data: { provider: "deepgram", scope: "space" } });
  await assert.rejects(
    () => h.askKey(w.as(agent("agt_assistant"), { actingFor: "usr_mia" }), {}),
    (e) => refusal(e).code === "validation.precondition_failed",
  );
});

test("choices: an unknown language or model is refused with what there is, off is said plainly, and mayManage follows policy.manage", async () => {
  const w = world({ admins: ["usr_admin"] });
  const mia = w.as(person("usr_mia"));
  await assert.rejects(
    () => h.configure(mia, { language: "tlh" }),
    (e) => /Spanish/.test(refusal(e).message ?? ""),
  );
  await assert.rejects(
    () => h.configure(mia, { model: "gpt-9" }),
    (e) => /Nova 3/.test(refusal(e).message ?? ""),
  );
  await assert.rejects(
    () => h.configure(mia, { provider: "whisper" }),
    (e) => /not known/.test(refusal(e).message ?? ""),
  );
  const eleven = await h.configure(mia, { provider: "elevenlabs" });
  assert.deepEqual(
    [eleven.provider, eleven.model],
    ["elevenlabs", "scribe_v2_realtime"],
    "a provider change takes its own default model",
  );
  await h.configure(mia, { provider: "deepgram" });
  await h.configure(mia, { on: false });
  assert.equal(await reason(h.session(mia, {})), "off");
  assert.equal((await h.status(mia, {})).mayManage, false);
  assert.equal((await h.status(w.as(person("usr_admin")), {})).mayManage, true);
});

test("a stored key the provider stopped taking marks the Space row failing, and a check that cannot reach the provider changes nothing", async () => {
  const w = world({ admins: ["usr_admin"] });
  const admin = w.as(person("usr_admin"));
  await spaceConnect(admin);
  w.answers.mint = fail("provider.network", "0".repeat(32));
  await assert.rejects(() => h.spaceCheck(admin, {}));
  assert.equal((await h.spaceStatus(admin, {})).state, "ok");
  w.answers.mint = fail("provider.auth_failed", "0".repeat(32));
  assert.equal((await h.spaceCheck(admin, {})).state, "failing");
  w.answers.mint = null;
  assert.equal((await h.spaceCheck(admin, {})).state, "ok");
});

test("the Space keeps a key for each provider and picks which one covers people; a person with no key of their own gets the picked provider with its own defaults", async () => {
  const w = world({ admins: ["usr_admin"] });
  const admin = w.as(person("usr_admin"));
  const mia = w.as(person("usr_mia"));
  await spaceConnect(admin);
  assert.deepEqual((await h.spaceStatus(admin, {})).keyed, ["deepgram"]);
  assert.equal(
    await reason(h.spaceConfigure(admin, { provider: "elevenlabs" })),
    "no_key",
    "a provider with no key cannot be picked",
  );
  assert.equal(await reason(h.spaceConfigure(admin, {})), "validation.bad_input");
  assert.equal(await reason(h.spaceConfigure(admin, { provider: "nope" })), "validation.bad_input");

  await h.spaceConnect(admin, { provider: "elevenlabs", fields: fields(), idempotencyKey: "s2" });
  const both = await h.spaceStatus(admin, {});
  assert.deepEqual([both.provider, both.keyed], ["elevenlabs", ["deepgram", "elevenlabs"]], "adding a key picks it");
  const viaEleven = await h.session(mia, {});
  assert.equal(viaEleven.provider, "elevenlabs");
  assert.equal(viaEleven.source, "space");
  assert.ok(viaEleven.url.startsWith("wss://api.elevenlabs.io/v1/speech-to-text/realtime?"));
  assert.ok(viaEleven.url.includes("model_id=scribe_v2_realtime"), "the person's Deepgram model is not carried over");
  assert.deepEqual(viaEleven.protocols, []);

  const back = await h.spaceConfigure(admin, { provider: "deepgram" });
  assert.equal(back.provider, "deepgram");
  assert.equal(back.on, true, "picking keeps the switch");
  assert.equal((await h.session(mia, {})).provider, "deepgram");
  const off = await h.spaceConfigure(admin, { on: false });
  assert.deepEqual([off.on, off.provider], [false, "deepgram"]);

  const gone = await h.spaceDisconnect(admin, {});
  assert.deepEqual(
    [gone.set, gone.provider, gone.keyed],
    [true, "elevenlabs", ["elevenlabs"]],
    "removing the picked key moves the pick to the one left",
  );
  assert.equal((await h.spaceDisconnect(admin, {})).set, false);
});

test("Check now is a one-second grant against the picked provider, and a refused key reads as failing", async () => {
  const w = world({ admins: ["usr_admin"] });
  const admin = w.as(person("usr_admin"));
  await h.spaceConnect(admin, { provider: "elevenlabs", fields: fields(), idempotencyKey: "s3" });
  const out = await h.spaceCheck(admin, {});
  assert.equal(out.state, "ok");
  const probe = w.minted.at(-1)!;
  assert.deepEqual([probe.provider, probe.ttl, probe.own], ["elevenlabs", 1, false]);
  w.answers.mint = fail("provider.auth_failed", "0".repeat(32), { message: "no" });
  assert.equal((await h.spaceCheck(admin, {})).state, "failing");
});

test("a session asks the provider to favour Vyre, the Space, its agents and its people, and a read that fails only leaves its words out", async () => {
  const w = world({ admins: ["usr_admin"] });
  await spaceConnect(w.as(person("usr_admin")));
  const mia = w.as(person("usr_mia"));
  const url = new URL((await h.session(mia, {})).url);
  assert.deepEqual(
    url.searchParams.getAll("keyterm"),
    ["Vyre", "Hart Reyes Law", "Intake", "Maya Chen", "Dana Vale"],
    "someone else's private agent is not named",
  );
  await h.spaceConnect(w.as(person("usr_admin")), { provider: "elevenlabs", fields: fields(), idempotencyKey: "s9" });
  const eleven = await h.session(mia, {});
  assert.deepEqual(JSON.parse(new URL(eleven.url).searchParams.get("keyterms")!), [
    "Vyre",
    "Hart Reyes Law",
    "Intake",
    "Maya Chen",
    "Dana Vale",
  ]);
  assert.equal(
    eleven.context,
    "Words that may come up: Vyre, Hart Reyes Law, Intake, Maya Chen, Dana Vale.",
    "the same words as a line for the first audio chunk",
  );
  assert.equal(new URL(url.toString()).searchParams.has("keyterm"), true);
  const quiet = world({ admins: ["usr_admin"] });
  const call = quiet.as(person("usr_admin")).call;
  await spaceConnect(quiet.as(person("usr_admin")));
  const ctx = {
    ...quiet.as(person("usr_mia")),
    call: async (cap: string, i: unknown) => {
      if (cap === "spaces.get" || cap === "access.principals.list") throw new Error("no");
      return call(cap, i);
    },
  };
  assert.deepEqual(new URL((await h.session(ctx, {})).url).searchParams.getAll("keyterm"), ["Vyre"]);
});

test("speak: only another capability may ask, from the Space's ElevenLabs key, one sentence at a time", async () => {
  const w = world({ admins: ["usr_admin"] });
  const admin = w.as(person("usr_admin"));
  const ask = { text: "Three items, about twelve minutes.", voice: "voice_1", requestId: "req_1" };
  assert.equal(await reason(h.speak(w.as(agent("agt_otto"), { depth: 0 }), ask)), "permission.no_grant", "a direct call by an agent");
  assert.equal(await reason(h.speak(w.as(person("usr_admin"), { depth: 0 }), ask)), "permission.no_grant", "a direct call by a person");

  const nested = w.as(agent("agt_otto"), { depth: 1, callerCap: "huddles.say" });
  assert.equal(await reason(h.speak(w.as(agent("agt_otto"), { depth: 1, callerCap: "mail.send" }), ask)), "permission.no_grant", "another capability nesting through");
  assert.equal(await reason(h.speak(w.as(agent("agt_otto"), { depth: 1 }), ask)), "permission.no_grant", "a nested call with no capability named");
  assert.equal(await reason(h.speak(nested, ask)), "no_key", "no ElevenLabs key yet");
  await h.spaceConnect(admin, { provider: "deepgram", fields: fields(), idempotencyKey: "dg" });
  assert.equal(await reason(h.speak(nested, ask)), "no_key", "a Deepgram key cannot speak");

  await h.spaceConnect(admin, { provider: "elevenlabs", fields: fields("el_key_fake"), idempotencyKey: "el" });
  const out = await h.speak(nested, { ...ask, threadId: "thr_room" });
  assert.equal(out.format, "pcm_16000");
  assert.equal(out.ms, 1000);
  assert.equal(out.characters, ask.text.length);
  assert.equal(out.requestId, "req_1");
  assert.equal(Buffer.from(out.audio, "base64").length, 32_000);
  assert.equal(w.spoken.length, 1);
  assert.deepEqual(
    w.calls.filter((c) => c.cap === "engine.spend.record_tool").map((c) => c.input),
    [{ tool: "elevenlabs:tts", costMicros: ask.text.length * 40, estimated: true, key: "tts:req_1", threadId: "thr_room" }],
    "the characters are paid for once at the list price, under the sentence's request id, in the chat",
  );
  assert.match(w.spoken[0]!.handle, /\.api_key$/, "the module hands over a handle, never a key");
  assert.ok(!JSON.stringify(w.spoken).includes("el_key_fake"), "no key in what the host was asked");

  await assert.rejects(h.speak(nested, { ...ask, text: "x".repeat(400) }));
  assert.equal(await reason(h.speak(nested, { ...ask, text: "  " })), "validation.bad_input");
  w.answers.speak = Object.assign(new Error("down"), { error: { code: "provider.unavailable" } });
  assert.equal(await reason(h.speak(nested, ask)), "provider.unavailable");
});

test("closing a session counts its minutes once at the provider's list price, in the chat it was opened from, and only for the person who opened it", async () => {
  const w = world({ admins: ["usr_admin"] });
  const mia = w.as(person("usr_mia"), { thread: "thr_talk" });
  await connect(mia);
  const out = await h.session(mia, {});
  assert.ok(out.sessionId);
  const later = { ...mia, now: () => mia.now() + 150_000 };
  assert.deepEqual(await h.sessionEnd(w.as(person("usr_noah")), { sessionId: out.sessionId }).catch((e) => refusal(e).reason), "not_found");
  assert.deepEqual(await h.sessionEnd(later, { sessionId: out.sessionId }), { minutes: 3, recorded: true });
  const charge = w.calls.filter((c) => c.cap === "engine.spend.record_tool").map((c) => c.input);
  assert.deepEqual(charge, [{ tool: "talk:deepgram", costMicros: 14_499, estimated: true, key: `talk:${out.sessionId}`, threadId: "thr_talk", personId: "usr_mia" }]);
  assert.deepEqual(await h.sessionEnd(later, { sessionId: out.sessionId }), { minutes: 0, recorded: false }, "a second close adds nothing");
});

test("a session the page never closed is billed when the person opens the next one, or by the sweep after an hour, as of its mint", async () => {
  const w = world();
  const mia = w.as(person("usr_mia"), { thread: "thr_talk" });
  await connect(mia);
  const first = await h.session(mia, {});
  const later = { ...mia, now: () => mia.now() + 300_000 };
  const second = await h.session(later, {});
  const charges = () => w.calls.filter((c) => c.cap === "engine.spend.record_tool").map((c) => c.input as { key: string; costMicros: number; personId?: string });
  assert.ok(true);
  assert.deepEqual(charges().map((c) => [c.key, c.costMicros]), [[`talk:${first.sessionId}`, 24_165]], "the earlier open session ends at the new mint: 5 minutes");
  const hourLater = { ...mia, now: () => mia.now() + 66 * 60_000 };
  assert.equal(await h.sweepSessions(hourLater), 1);
  assert.deepEqual(charges().map((c) => [c.key, c.costMicros]).at(-1), [`talk:${second.sessionId}`, 289_980], "the sweep bills the 60-minute cap: how long it ran is not known");
  assert.equal(charges().at(-1)!.personId, "usr_mia", "the charge carries the person");
  assert.equal(await h.sweepSessions(hourLater), 0);
});
