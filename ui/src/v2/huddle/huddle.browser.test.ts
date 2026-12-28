// A huddle in real Chromium, on a booted daemon: two people hear each other over the audio mesh, an agent's line is played, and it is cut off when a person talks over it.
// The page runs this lane's own media.ts and live.ts maps on the real live provider with the app's frames seam (session.frames), and media.ts (bundled with the lib/huddle-mesh.ts and lib/speech.ts it imports), with a fake microphone. Frames come over the daemon's live socket; signals are huddles.signal calls.
// Only the vendors are stand-ins: the model (scripted, it calls huddles_say) and ElevenLabs (half a second of audio per sentence). Needs Chromium: CHROME_BIN names it, else the one playwright-core installed. VYRE_REQUIRE_BROWSERS=1 makes a missing browser a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { API_KEY, boot, connect, hostLog, lastAgentReply, makeAgent, scriptedModel, seededDir, stop, waitFor } from "../../../../test/support/eco-live.ts";
import { join } from "../../../../test/member-key-kit.ts";
import { fullChromium } from "../../../../test/support/full-chromium.ts";
import type { Daemon } from "../../../../host/src/daemon/daemon.ts";

const need = createRequire(import.meta.url);
const required = (process.env["VYRE_REQUIRE_BROWSERS"] ?? "").split(",").some((x) => x.trim() === "1" || x.trim() === "chromium");
let pw: typeof import("playwright-core") | null = null;
try { pw = need("playwright-core"); } catch { pw = null; }
const exe = fullChromium(pw);
const skip = pw === null || exe === "" ? (required ? false : "needs playwright-core and a full Chromium") : false;

const EL_KEY = "el_space_FAKEsecretVALUE0123456789abcdef"; // secret-scan: fake
const HERE = new URL("./", import.meta.url).pathname;

// what the page does: the surface's own media module on a ctx.data made of fetch and the live socket, plus counters the test reads
const ENTRY = `
import { createAudioOut, createHuddleMedia } from "${HERE}media.ts";
import { maps } from "${HERE}live.ts";
import { createLiveProvider } from "${HERE}../provider/live.ts";
const q = new URLSearchParams(location.search);
const token = q.get("token"), me = q.get("me"), thread = q.get("thread");
const call = async (cap, input) => {
  const r = await fetch("/v1/" + cap.replaceAll(".", "/"), { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(input) });
  const b = await r.json();
  if (!r.ok) { const e = new Error((b.error && b.error.message) || "failed"); e.sentence = e.message; throw e; }
  return b.data ?? b;
};
const handlers = new Set();
const ticket = (await (await fetch("/sync/v1/ticket", { method: "POST", headers: { authorization: "Bearer " + token } })).json()).data.ticket;
const ws = new WebSocket("ws://" + location.host + "/sync/v1/ws?ticket=" + ticket);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("no live socket")); });
ws.onmessage = (e) => { let f; try { f = JSON.parse(e.data); } catch { return; } for (const h of handlers) h(f); };
// the real provider (provider/live.ts) with this lane's own maps, over the app's frames seam: the same path the app takes
const client = { call, frames: { subscribe: (l) => { handlers.add(l); return () => handlers.delete(l); }, send: (f) => { ws.send(JSON.stringify(f)); return true; } } };
const data = createLiveProvider(client, maps, { now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } });
const pcs = [], heard = new Map();
const ctx = new AudioContext({ sampleRate: 16000 });
window.__audio = { started: 0, stopped: 0 };
const make = ctx.createBufferSource.bind(ctx);
ctx.createBufferSource = () => { const s = make(); const st = s.start.bind(s), sp = s.stop.bind(s); s.start = (at) => { window.__audio.started++; return st(at); }; s.stop = () => { window.__audio.stopped++; return sp(); }; return s; };
const audio = createAudioOut(ctx);
window.__playing = () => audio.playing();
const started = await data.act("huddle.join", { threadId: thread });
const room = started.huddle;
window.__huddleId = room.huddleId;
const media = createHuddleMedia({
  data, me, later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, audio,
  mic: () => navigator.mediaDevices.getUserMedia({ audio: true }),
  newPeer: () => { const pc = new RTCPeerConnection({ iceServers: [] }); pcs.push(pc); return pc; },
  attach: (who, s) => { const a = new Audio(); a.srcObject = s; a.play().catch((e) => { window.__playError = String(e); }); heard.set(who, s.getTracks().length); return () => a.remove(); },
  onRoster: (h) => { window.__roster = h; },
});
await media.start(room);
window.__ready = true;
window.__stats = async () => {
  const out = { inPackets: 0, energy: 0, outPackets: 0, links: media.links(), heard: Object.fromEntries(heard) };
  for (const pc of pcs) for (const r of (await pc.getStats()).values()) {
    if (r.type === "inbound-rtp" && r.kind === "audio") { out.inPackets += r.packetsReceived; out.energy += r.totalAudioEnergy ?? 0; }
    if (r.type === "outbound-rtp" && r.kind === "audio") out.outPackets += r.packetsSent;
  }
  return out;
};
window.__leave = async () => { media.leave(); await data.act("huddle.leave", { id: room.huddleId }); };
`;

function elevenlabs() {
  const spoken: string[] = [];
  return {
    spoken,
    fetch: async (url: string, init?: { headers?: Record<string, string>; body?: unknown }) => {
      if (url.startsWith("https://api.elevenlabs.io/v1/single-use-token/")) return { status: 200, text: async () => JSON.stringify({ token: "tok" }), arrayBuffer: async () => new ArrayBuffer(0) };
      spoken.push((JSON.parse(String(init?.body)) as { text: string }).text);
      return { status: 200, text: async () => "", arrayBuffer: async () => new Uint8Array(16_000).buffer }; // half a second per sentence
    },
  };
}
const as = (d: Daemon) => async (who: string, cap: string, input: unknown = {}) => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input) });
  const b = (await r.json()) as { data?: Record<string, unknown> & { huddle?: { parties: { kind: string; state: string }[] }; thread?: { threadId: string }; folder?: { id: string }; provider?: { handle: string } }; error?: unknown };
  return { status: r.status, data: (b.data ?? b) as NonNullable<typeof b.data>, error: b.error };
};

test("chromium: two people hear each other, the agent's line plays, and it is cut off when a person talks over it", { timeout: 300_000, skip }, async () => {
  assert.ok(pw !== null && exe !== "", "playwright-core and a full Chromium are installed");
  const el = elevenlabs();
  let huddleId = "";
  const model = scriptedModel(async function* (input, run) {
    if (/say hello aloud/.test(input.trigger?.body ?? "") && huddleId !== "") {
      yield* run("tool_search", { query: "huddle say aloud" });
      const r = yield* run("huddles_say", { text: "Morning. Three items today. First, the clinic list." });
      yield { type: "text", text: r.ok ? "Said." : `FAILED ${JSON.stringify(r.content).slice(0, 300)}` };
    }
  });
  let watch: ReturnType<typeof setInterval> | null = null;
  const d = await boot(seededDir(), model, { vault: undefined, seams: { fetch: el.fetch } });
  const api = as(d);
  const bundle = await build({ stdin: { contents: ENTRY, resolveDir: HERE, loader: "ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", logLevel: "silent" });
  const JS = bundle.outputFiles[0]!.text;
  const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">${JS.replaceAll("</script", "<\\/script")}</script>`;
  const browser = await pw!.chromium.launch({
    executablePath: exe,
    args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,PrivateNetworkAccessChecks,BlockInsecurePrivateNetworkRequests"],
  });
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Dex", "You help the team.");
    const keys = await api(d.token, "vault.folders.create", { idempotencyKey: "v-ai", name: "AI accounts", scope: "shared" });
    const acct = await api(d.token, "providers.add", { idempotencyKey: "v-acct", providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}A`, name: "Team AI", scope: "shared", folderId: keys.data.folder!.id });
    assert.equal((await api(d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: acct.data.provider!.handle }, idempotencyKey: "v-upd" })).status, 200);
    assert.equal((await api(d.token, "talk.space.connect", { provider: "elevenlabs", fields: [{ key: "api_key", value: EL_KEY, secret: true }], idempotencyKey: "el-space" })).status, 200);
    const ana = await join(d, "ana");
    const ben = await join(d, "ben");
    const thread = (await api(ana.token, "chat.start", { kind: "chat", agentIds: [agentId], personId: ben.personId, idempotencyKey: "hb-chat" })).data.thread!.threadId as string;

    const open = async (who: { personId: string; token: string }) => {
      const page = await (await browser.newContext()).newPage();
      page.on("pageerror", (e) => console.log("pageerror", who.personId, String(e)));
      await page.route(`${d.url}/__huddle/**`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
      await page.goto(`${d.url}/__huddle/page.html?token=${who.token}&me=${who.personId}&thread=${thread}`);
      await page.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, null, { timeout: 30_000 });
      return page;
    };
    const stats = (p: Awaited<ReturnType<typeof open>>) => p.evaluate(() => (window as unknown as { __stats(): Promise<Record<string, unknown> & { links: Record<string, string>; inPackets: number; energy: number; outPackets: number }> }).__stats());
    const pa = await open(ana);
    const pb = await open(ben);
    huddleId = await pa.evaluate(() => (window as unknown as { __huddleId: string }).__huddleId);

    // 1. the people hear each other: packets and sound in, packets out, one connected link each
    const settled = async (p: Awaited<ReturnType<typeof open>>) => {
      let s = await stats(p);
      for (let i = 0; i < 100; i++) {
        s = await stats(p);
        if (Object.values(s.links).filter((x) => x === "connected").length === 1 && s.inPackets >= 25 && s.energy > 0 && s.outPackets >= 25) return s;
        await new Promise((r) => setTimeout(r, 300));
      }
      return s;
    };
    const [sa, sb] = await Promise.all([settled(pa), settled(pb)]);
    for (const [who, s] of [["Ana", sa], ["Ben", sb]] as const) {
      assert.ok(s.inPackets >= 25 && s.energy > 0, `${who} heard the other person: ${JSON.stringify(s)}`);
      assert.ok(s.outPackets >= 25, `${who}'s microphone went out`);
      assert.deepEqual(Object.values(s.links), ["connected"]);
    }

    // 2. the agent speaks (Ana asks): its sentences reach both pages and play
    await api(ana.token, "chat.post", { threadId: thread, body: "say hello aloud", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "voice-ask" });
    let lastReply = "";
    watch = setInterval(() => void lastAgentReply(d, thread).then((r) => (lastReply = String(r)), () => undefined), 2000);
    watch.unref();
    const audioOf = (p: Awaited<ReturnType<typeof open>>) => p.evaluate(() => ({ ...(window as unknown as { __audio: { started: number; stopped: number } }).__audio, playing: (window as unknown as { __playing(): number }).__playing() }));
    await waitFor(async () => ((await audioOf(pa)).started >= 3 ? true : null), 60_000, () => `spoken ${JSON.stringify(el.spoken)} reply ${lastReply} log ${hostLog(d).slice(-1200)}`);
    const heardA = await audioOf(pa), heardB = await audioOf(pb);
    assert.ok(heardA.started >= 3 && heardA.playing > 0, `Ana plays the agent's line: ${JSON.stringify(heardA)}`);
    assert.ok(heardB.started >= 3, `Ben plays it too: ${JSON.stringify(heardB)}`);

    // 3. Ben talks over the agent: the server cuts it and both pages stop playing at once
    const cut = await api(ben.token, "huddles.speaking", { huddleId, on: true });
    assert.equal(cut.status, 200, JSON.stringify(cut));
    await waitFor(async () => (((await audioOf(pa)).playing === 0) ? true : null), 10_000, () => "Ana still plays after the cut");
    await waitFor(async () => (((await audioOf(pb)).playing === 0) ? true : null), 10_000, () => "Ben still plays after the cut");
    const afterA = await audioOf(pa);
    assert.ok(afterA.stopped >= 1, "what was playing was stopped");
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal((await audioOf(pa)).started, afterA.started, "nothing more of the cut line is played");

    // Ben leaves: the room says one person is left
    await pb.evaluate(() => (window as unknown as { __leave(): Promise<unknown> }).__leave());
    const room = (await api(ana.token, "huddles.get", { threadId: thread })).data.huddle;
    assert.equal(room!.parties.filter((p: { kind: string; state: string }) => p.kind === "person" && p.state === "in").length, 1);
  } finally {
    if (watch) clearInterval(watch);
    await browser.close();
    await stop(d);
  }
});
