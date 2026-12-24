// Real Chromium peers in one huddle, for the huddles.*.browser tests: each has a (fake) microphone and joins on a booted daemon over a WebRTC mesh. Nothing is stubbed between them:
// the page runs lib/huddle-mesh.ts (stripped of its types, the same file the app uses), signals go through huddles.signal and the daemon's live socket, and the audio goes browser to browser.
// A test reads each side's own RTP statistics: packets and energy that came in, from the other person's microphone.
// Needs Chromium: CHROME_BIN names it, else the one playwright-core installed. VYRE_REQUIRE_BROWSERS=1 makes a missing browser a failure; without it the tests skip.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { stripTypeScriptTypes } from "node:module";
import { boot, seededDir } from "../memory-live-kit.ts";
import { standIn } from "../member-key-kit.ts";
import { fullChromium } from "./full-chromium.ts";

const need = createRequire(import.meta.url);
const required = (process.env["VYRE_REQUIRE_BROWSERS"] ?? "").split(",").some((x) => x.trim() === "1" || x.trim() === "chromium");
let pw: typeof import("playwright-core") | null = null;
let pwMissing: unknown = null;
try {
  pw = need("playwright-core");
} catch (e) {
  pwMissing = e; // skipped below
}
const exe = fullChromium(pw);

const CLOCK_JS = stripTypeScriptTypes(fs.readFileSync(new URL("../../kernel/src/clock/index.ts", import.meta.url), "utf8"));
const MESH_JS = stripTypeScriptTypes(fs.readFileSync(new URL("../../lib/huddle-mesh.ts", import.meta.url), "utf8"));
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
import { createMesh } from "/__huddle/mesh.js";
import { realClock } from "/__huddle/clock.js";
const q = new URLSearchParams(location.search);
const token = q.get("token"), me = q.get("me"), thread = q.get("thread");
const call = async (cap, input) => {
  const r = await fetch("/v1/" + cap.replaceAll(".", "/"), { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(input) });
  const b = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(b));
  return b.data ?? b;
};
const pcs = [];
window.__log = [];
const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
let ice = null;
window.__refreshes = 0;
const ticket = (await (await fetch("/sync/v1/ticket", { method: "POST", headers: { authorization: "Bearer " + token } })).json()).data.ticket;
const ws = new WebSocket("ws://" + location.host + "/sync/v1/ws?ticket=" + ticket);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("no live socket")); });
let huddleId = "";
const heard = new Map();
const mesh = createMesh({
  me,
  stream,
  send: (to, s) => call("huddles.signal", { huddleId, to, kind: s.kind, data: s.data }),
  newPeer: () => { const pc = new RTCPeerConnection({ iceServers: (ice?.servers ?? []).map((s) => ({ ...s, urls: q.get("udp") === "1" ? s.urls.filter((u) => u.includes("transport=udp")) : s.urls })), ...(q.get("relay") === "1" ? { iceTransportPolicy: "relay" } : {}) }); pcs.push(pc); return pc; },
  onRemote: (who, s) => { const a = new Audio(); a.srcObject = s; a.play().catch((e) => window.__log.push("play " + e)); heard.set(who, s.getTracks().length); },
  clock: realClock,
  refreshMinMs: 300,
  refreshIce: async () => {
    const r = await call("huddles.ice", { huddleId });
    if (!r.ice) return null;
    ice = r.ice;
    window.__refreshes++;
    window.__lastUser = r.ice.servers[0].username;
    return { config: { iceServers: r.ice.servers.map((s) => ({ ...s, urls: q.get("udp") === "1" ? s.urls.filter((u) => u.includes("transport=udp")) : s.urls })), ...(q.get("relay") === "1" ? { iceTransportPolicy: "relay" } : {}) }, ttl: r.ice.ttl };
  },
  onLink: (who, st) => window.__log.push(who + ":" + st),
  onError: (who, e) => window.__log.push("error " + who + " " + String(e)),
});
ws.onmessage = (e) => {
  const f = JSON.parse(e.data);
  if (f.t === "hsig") mesh.signal(f.from, { kind: f.kind, data: f.data });
};
const started = await call("huddles.start", { threadId: thread });
huddleId = started.huddle.huddleId;
ice = started.ice ?? null;
window.__ice = ice;
if (ice) mesh.armIce(ice.ttl);
mesh.join(started.huddle.parties);
window.__ready = true;
window.__stats = async () => {
  const out = { inPackets: 0, inBytes: 0, energy: 0, outPackets: 0, links: mesh.state(), heard: Object.fromEntries(heard), ice: !!ice };
  for (const pc of pcs) for (const r of (await pc.getStats()).values()) {
    if (r.type === "inbound-rtp" && r.kind === "audio") { out.inPackets += r.packetsReceived; out.inBytes += r.bytesReceived; out.energy += r.totalAudioEnergy ?? 0; }
    if (r.type === "outbound-rtp" && r.kind === "audio") out.outPackets += r.packetsSent;
  }
  out.paths = [];
  for (const pc of pcs) {
    const all = await pc.getStats();
    for (const r of all.values()) if (r.type === "transport" && r.selectedCandidatePairId) {
      const pair = all.get(r.selectedCandidatePairId);
      out.paths.push({ local: all.get(pair.localCandidateId)?.candidateType, remote: all.get(pair.remoteCandidateId)?.candidateType, protocol: all.get(pair.localCandidateId)?.protocol, relayProtocol: all.get(pair.localCandidateId)?.relayProtocol });
    }
  }
  return out;
};
window.__leave = () => { mesh.close(); return call("huddles.leave", { huddleId }); };
</script>`;

/** What a page says of its own audio: packets and sound each way, its links, who it hears, and the path each connection took. */
interface Stats {
  inPackets: number;
  inBytes: number;
  energy: number;
  outPackets: number;
  links: Record<string, string>;
  heard: Record<string, number>;
  ice: boolean;
  paths: Array<{ local?: string; remote?: string; protocol?: string; relayProtocol?: string }>;
}

export async function withPeers(
  run: (x: {
    d: Awaited<ReturnType<typeof boot>>;
    browser: import("playwright-core").Browser;
    open(who: { personId: string; token: string }, thread: string, relay?: boolean): Promise<import("playwright-core").Page>;
    stats(p: import("playwright-core").Page): Promise<Stats>;
    settled(p: import("playwright-core").Page, links: number): Promise<Stats>;
  }) => Promise<void>,
  extra: Record<string, unknown> = {},
): Promise<void> {
  assert.ok(pw !== null && exe !== "", "playwright-core and a full Chromium are installed");
  const d = await boot(seededDir(), standIn, undefined, extra);
  const browser = await pw!.chromium.launch({
    executablePath: exe,
    args: [
      "--no-sandbox",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,PrivateNetworkAccessChecks,BlockInsecurePrivateNetworkRequests",
    ],
  });
  try {
    const open = async (who: { personId: string; token: string }, thread: string, relay = false) => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      page.on("pageerror", (e) => console.log("pageerror", who.personId, String(e)));
      const base = `${d.url}/__huddle`;
      await page.route(`${base}/**`, (r) => {
        const u = new URL(r.request().url());
        if (u.pathname === "/__huddle/mesh.js") return r.fulfill({ status: 200, contentType: "text/javascript", body: MESH_JS });
          if (u.pathname === "/__huddle/clock.js") return r.fulfill({ status: 200, contentType: "text/javascript", body: CLOCK_JS });
        return r.fulfill({ status: 200, contentType: "text/html", body: PAGE });
      });
      await page.goto(`${base}/page.html?token=${who.token}&me=${who.personId}&thread=${thread}${relay ? "&relay=1&udp=1" : ""}`);
      await page.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, null, { timeout: 30_000 });
      return page;
    };
    const stats = (p: Awaited<ReturnType<typeof open>>) =>
      p.evaluate(() => (window as unknown as { __stats(): Promise<Stats> }).__stats());
    // audio is flowing on every link: packets and sound in, packets out, each link connected
    const settled = async (p: Awaited<ReturnType<typeof open>>, links: number) => {
      let s = await stats(p);
      for (let i = 0; i < 100; i++) {
        s = await stats(p);
        const up = Object.values(s.links).filter((x) => x === "connected").length;
        if (up === links && s.inPackets >= 25 * links && s.energy > 0 && s.outPackets >= 25 * links) return s;
        await new Promise((r) => setTimeout(r, 300));
      }
      return s;
    };
    await run({ d, browser, open, stats, settled });
  } finally {
    await browser.close();
    await d.stop();
  }
}

/** Why these tests do not run here, or false when they do. */
export const skip = pw === null || exe === "" ? (required ? false : "needs playwright-core and a full Chromium") : false;
