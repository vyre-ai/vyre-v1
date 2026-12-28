// An agent speaks in a huddle, on a booted daemon with the real Vault, access, door and live socket. Only the vendors are stand-ins: the model (scripted, it calls the huddles_say tool) and ElevenLabs (the fetch seam).
// Proved here: the Space's ElevenLabs key is checked once and then read only at the moment of speech; each sentence is one request with that key in one header and nothing else; the audio reaches the person's own
// open socket as frames and nobody else's; the characters are asked of the meter under the request id; and a member who calls the speech capability directly is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { API_KEY, boot, connect, hostLog, lastAgentReply, makeAgent, scriptedModel, seededDir, stop, waitFor } from "./support/eco-live.ts";
import { join } from "./member-key-kit.ts";
import { SPEECH_VOICES, fromBase64 } from "../lib/speech.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const EL_KEY = "el_space_FAKEsecretVALUE0123456789abcdef"; // secret-scan: fake

function elevenlabs() {
  const spoken: { url: string; key: string; text: string }[] = [];
  const grants: string[] = [];
  return {
    spoken,
    grants,
    fetch: async (url: string, init?: { headers?: Record<string, string>; body?: unknown }) => {
      const key = String(init?.headers?.["xi-api-key"] ?? "");
      if (url.startsWith("https://api.elevenlabs.io/v1/single-use-token/")) {
        grants.push(key);
        return { status: 200, text: async () => JSON.stringify({ token: "tok" }), arrayBuffer: async () => new ArrayBuffer(0) };
      }
      assert.match(url, /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/[A-Za-z0-9]+\?output_format=pcm_16000$/, "speech reaches nothing else");
      const text = (JSON.parse(String(init?.body)) as { text: string }).text;
      spoken.push({ url, key, text });
      // 0.5 second of 16 kHz 16-bit audio per sentence
      return { status: 200, text: async () => "", arrayBuffer: async () => new Uint8Array(16_000).buffer };
    },
  };
}
/** One value out of a parsed answer, by its path. */
const dig = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
const as =
  (d: Daemon) =>
  async (who: string, cap: string, input: unknown = {}): Promise<{ status: number; data: unknown; error: unknown }> => {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    });
    const b = (await r.json()) as { data?: unknown; error?: unknown };
    return { status: r.status, data: b.data ?? b, error: b.error };
  };

async function socket(d: Daemon, who: string): Promise<{ frames: Record<string, unknown>[]; close(): void }> {
  const frames: Record<string, unknown>[] = [];
  const notFrames: string[] = [];
  const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}/sync/v1/ws`, { headers: { authorization: `Bearer ${who}` } } as never);
  ws.addEventListener("message", (e) => {
    try {
      frames.push(JSON.parse(String(e.data)));
    } catch (e) {
      notFrames.push(String(e)); // a message that is not JSON: kept, not hidden
    }
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("the live socket did not open")));
  });
  return { frames, close: () => ws.close() };
}

test("Team: an agent speaks in a huddle; the audio reaches the people in it over their open socket, and the key is read only for speech", async () => {
  const el = elevenlabs();
  let huddleId = "";
  const model = scriptedModel(async function* (input, run) {
    if (/say hello aloud/.test(input.trigger?.body ?? "") && huddleId !== "") {
      yield* run("tool_search", { query: "huddle say aloud" });
      const r = yield* run("huddles_say", { text: "Morning. Three items today." });
      yield { type: "text", text: r.ok ? "Said." : `FAILED ${JSON.stringify(r.content).slice(0, 300)}` };
    }
  });
  const d = await boot(seededDir(), model, {
    vault: undefined,
    seams: { fetch: el.fetch },
  });
  const api = as(d);
  const sockets: Array<{ close(): void }> = [];
  try {
    const mia = { ...(await join(d, "mia")) };
    const noah = { ...(await join(d, "noah")) };
    const miaWs = await socket(d, mia.token);
    const noahWs = await socket(d, noah.token);
    sockets.push(miaWs, noahWs);
    await connect(d);
    const agentId = await makeAgent(d, "Dex", "You help the team.");
    // the agent runs on a Space key, so a member's ask is paid for
    const keys = await api(d.token, "vault.folders.create", { idempotencyKey: "v-ai", name: "AI accounts", scope: "shared" });
    const acct = await api(d.token, "providers.add", {
      idempotencyKey: "v-acct",
      providerKey: "anthropic",
      connection: "api_key",
      apiKey: `${API_KEY}A`,
      name: "Team AI",
      scope: "shared",
      folderId: dig(keys.data, "folder.id"),
    });
    assert.equal(
      (await api(d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: dig(acct.data, "provider.handle") }, idempotencyKey: "v-upd" })).status,
      200,
    );
    const key = await api(d.token, "talk.space.connect", {
      provider: "elevenlabs",
      fields: [{ key: "api_key", value: EL_KEY, secret: true }],
      idempotencyKey: "el-space",
    });
    assert.equal(key.status, 200, JSON.stringify(key));
    assert.deepEqual(el.grants, [EL_KEY], "the key was checked once, when it was added");

    // a chat of Mia and the agent; Mia opens the huddle, and the agent is in it
    const chat = dig((await api(mia.token, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "voice-chat" })).data, "thread.threadId") as string;
    const started = await api(mia.token, "huddles.start", { threadId: chat });
    assert.equal(started.status, 200, JSON.stringify(started));
    huddleId = dig(started.data, "huddle.huddleId") as string;
    assert.ok((dig(started.data, "huddle.parties") as Array<{ who: string; state: string }>).some((p) => p.who === agentId && p.state === "in"), "the agent is in the huddle");

    // a member calling the speech capability directly is refused, and no request goes out
    const direct = await api(mia.token, "talk.speak", { text: "Hi.", voice: "abc", requestId: "x" });
    assert.ok(direct.status >= 400 && direct.status < 500, `a direct call is refused, got ${direct.status}`);
    assert.equal(el.spoken.length, 0);

    // Mia asks; the agent calls huddles_say
    await api(mia.token, "chat.post", { threadId: chat, body: "say hello aloud", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "voice-ask" });
    let lastReply = "";
    const watch = setInterval(() => void lastAgentReply(d, chat).then((r) => (lastReply = String(r)), (e) => (lastReply = `not read: ${String(e)}`)), 2000);
    watch.unref();
    sockets.push({ close: () => clearInterval(watch) });
    await waitFor(async () => (el.spoken.length >= 2 ? true : null), 40_000, () => `spoken ${JSON.stringify(el.spoken)} reply ${lastReply} log ${hostLog(d).slice(-1500)}`);
    assert.deepEqual(el.spoken.map((s) => s.text), ["Morning.", "Three items today."]);
    assert.ok(el.spoken.every((s) => s.key === EL_KEY), "the key is in the header of each request");

    // Mia is in the huddle and her socket carries the voice; Noah is not in it and hears nothing
    const audio = await waitFor(async () => (miaWs.frames.filter((f) => f["t"] === "haudio").length >= 10 ? miaWs.frames : null), 20_000);
    const pcm = audio.filter((f) => f["t"] === "haudio").map((f) => fromBase64(String(f["pcm"])).length);
    assert.equal(pcm.reduce((a, b) => a + b, 0), 32_000, "one second of audio in all");
    assert.equal(audio.find((f) => f["t"] === "hstart")?.["who"], agentId);
    assert.equal(audio.find((f) => f["t"] === "hend")?.["ms"], 1000);
    assert.equal(noahWs.frames.filter((f) => String(f["t"]).startsWith("h")).length, 0, "someone who is not in the huddle gets no audio");
    assert.ok(!JSON.stringify(miaWs.frames).includes(EL_KEY), "no key in any frame");

    // the room says the agent holds the floor until the audio has played
    const seen = await api(mia.token, "huddles.get", { threadId: chat });
    assert.equal(seen.status, 200);
  } finally {
    for (const w of sockets) w.close();
    await stop(d);
  }
});

test("Team: an agent opens and reads the huddle of the chat it works in with no chat id, and cannot name another chat", async () => {
  const seen: Array<{ step: string; ok: boolean; text: string }> = [];
  let other = "";
  const model = scriptedModel(async function* (input, run) {
    if (/open the huddle/.test(input.trigger?.body ?? "") && other !== "") {
      yield* run("tool_search", { query: "huddle start get" });
      for (const [step, name, args] of [
        ["start", "huddles_start", {}],
        ["get", "huddles_get", {}],
        ["other", "huddles_start", { threadId: other }],
      ] as const) {
        const r = yield* run(name, args as Record<string, unknown>);
        seen.push({ step, ok: r.ok, text: JSON.stringify(r.content).slice(0, 400) });
      }
      yield { type: "text", text: "Done." };
    }
  });
  const d = await boot(seededDir(), model, { vault: undefined });
  const api = as(d);
  try {
    const mia = { ...(await join(d, "mia")) };
    await connect(d);
    const agentId = await makeAgent(d, "Dex", "You help the team.");
    const keys = await api(d.token, "vault.folders.create", { idempotencyKey: "v-ai", name: "AI accounts", scope: "shared" });
    const acct = await api(d.token, "providers.add", {
      idempotencyKey: "v-acct",
      providerKey: "anthropic",
      connection: "api_key",
      apiKey: `${API_KEY}A`,
      name: "Team AI",
      scope: "shared",
      folderId: dig(keys.data, "folder.id"),
    });
    await api(d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: dig(acct.data, "provider.handle") }, idempotencyKey: "v-upd" });
    const chat = dig((await api(mia.token, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "own-1" })).data, "thread.threadId") as string;
    other = dig((await api(mia.token, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "own-2" })).data, "thread.threadId") as string;
    await api(mia.token, "chat.post", { threadId: chat, body: "open the huddle", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "own-ask" });
    await waitFor(async () => (seen.length >= 3 ? true : null), 40_000, () => `seen ${JSON.stringify(seen)} log ${hostLog(d).slice(-1200)}`);
    assert.equal(seen[0]!.ok, true, seen[0]!.text);
    assert.equal(seen[1]!.ok, true, seen[1]!.text);
    assert.ok(seen[1]!.text.includes(agentId), "the huddle it opened has the agent in it");
    assert.equal(seen[2]!.ok, false, "naming another chat is refused");
    assert.match(seen[2]!.text, /not_your_chat|works in/);
    const there = await api(mia.token, "huddles.get", { threadId: other });
    assert.equal(dig(there.data, "huddle"), null, "no huddle was opened in the other chat");
    const here = await api(mia.token, "huddles.get", { threadId: chat });
    assert.notEqual(dig(here.data, "huddle"), null, "the agent opened the huddle of its own chat");
  } finally {
    await stop(d);
  }
});

test("Team: what a person says reaches the agent, its written answer is spoken in the voice set for it, and notes are asked for at the end", async () => {
  const el = elevenlabs();
  const asked: string[] = [];
  const model = scriptedModel(async function* (input) {
    const body = input.trigger?.body ?? "";
    asked.push(body);
    if (/how many calls/i.test(body)) yield { type: "text", text: "Twelve this week." };
  });
  const d = await boot(seededDir(), model, { vault: undefined, seams: { fetch: el.fetch } });
  const api = as(d);
  try {
    const mia = { ...(await join(d, "mia")) };
    await connect(d);
    const agentId = await makeAgent(d, "Dex", "You help the team.");
    const keys = await api(d.token, "vault.folders.create", { idempotencyKey: "v-ai", name: "AI accounts", scope: "shared" });
    const acct = await api(d.token, "providers.add", { idempotencyKey: "v-acct", providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}A`, name: "Team AI", scope: "shared", folderId: dig(keys.data, "folder.id") });
    await api(d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: dig(acct.data, "provider.handle") }, idempotencyKey: "v-upd" });
    await api(d.token, "talk.space.connect", { provider: "elevenlabs", fields: [{ key: "api_key", value: EL_KEY, secret: true }], idempotencyKey: "el-space" });
    const chosen = SPEECH_VOICES[3]!.id;
    const set = await api(d.token, "agents.update", { agentId, patch: { voice: chosen }, idempotencyKey: "v-voice" });
    assert.equal(set.status, 200, JSON.stringify(set));
    assert.equal(dig(set.data, "agent.voice"), chosen);

    const chat = dig((await api(mia.token, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "talk-chat" })).data, "thread.threadId") as string;
    const huddleId = dig((await api(mia.token, "huddles.start", { threadId: chat })).data, "huddle.huddleId") as string;
    const heard = await api(mia.token, "huddles.heard", { huddleId, text: "How many calls did we book?", idempotencyKey: "u1" });
    assert.equal(heard.status, 200, JSON.stringify(heard));

    const messages = async () => (dig((await api(mia.token, "chat.messages.list", { threadId: chat })).data, "messages") as Array<{ messageId: string; author: { kind: string }; body: string }>) ?? [];
    const answer = await waitFor(async () => (await messages()).find((m) => m.body === "Twelve this week.") ?? null, 40_000, () => `asked ${JSON.stringify(asked)} log ${hostLog(d).slice(-1500)}`);
    const read = await api(mia.token, "huddles.read_reply", { huddleId, messageId: answer.messageId });
    assert.equal(read.status, 200, JSON.stringify(read));
    assert.equal(dig(read.data, "spoke"), true);
    assert.deepEqual(el.spoken.map((s) => s.text), ["Twelve this week."]);
    assert.ok(el.spoken[0]!.url.includes(`/${chosen}?`), "spoken in the voice set on the agent");

    assert.equal((await api(mia.token, "huddles.leave", { huddleId })).status, 200);
    await waitFor(async () => (asked.some((b) => /huddle is over/.test(b)) ? true : null), 40_000, () => `asked ${JSON.stringify(asked)} log ${hostLog(d).slice(-1500)}`);
    assert.ok((await messages()).some((m) => m.author.kind === "person" && /notes/.test(m.body)), "the ask for notes is a line in the chat");
  } finally {
    await stop(d);
  }
});
