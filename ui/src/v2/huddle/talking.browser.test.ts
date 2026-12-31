// Talking with an agent in real Chromium, on a booted daemon, through the surface itself: I say a sentence, it lands in the chat, the agent answers, the answer is played, talking over it stops it,
// and leaving asks for notes. Stand-ins: the model (scripted), ElevenLabs (the fetch seam, and a speech socket in the page that "hears" what the test says), and a fake microphone. Needs Chromium: CHROME_BIN names it, else the one playwright-core installed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { API_KEY, boot, connect, hostLog, makeAgent, scriptedModel, seededDir, stop, waitFor } from "../../../../test/support/eco-live.ts";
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

const SHOTS = process.env["VYRE_SHOTS"] ?? "";

const ENTRY = `
import { mount } from "${HERE}index.ts";
import { maps } from "${HERE}live.ts";
import { createLiveProvider } from "${HERE}../provider/live.ts";
const q = new URLSearchParams(location.search);
const token = q.get("token"), me = q.get("me"), thread = q.get("thread");
window.__calls = [];
const call = async (cap, input) => {
  window.__calls.push(cap);
  const r = await fetch("/v1/" + cap.replaceAll(".", "/"), { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(input ?? {}) });
  const b = await r.json();
  if (!r.ok) { const e = new Error((b.error && b.error.message) || "failed"); e.sentence = e.message; throw e; }
  return b.data ?? b;
};
const Real = window.WebSocket;
window.__sockets = 0;
window.WebSocket = class {
  constructor(url, p) {
    if (!String(url).startsWith("wss://api.elevenlabs.io/")) return new Real(url, p);
    window.__sockets++;
    this.readyState = 0;
    setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 10);
    window.__hear = (kind, text) => this.onmessage({ data: JSON.stringify({ message_type: kind, text }) });
  }
  send() {}
  close() { this.readyState = 3; }
};
window.__audio = { started: 0, stopped: 0 };
const make = AudioContext.prototype.createBufferSource;
AudioContext.prototype.createBufferSource = function () { const s = make.call(this); const st = s.start.bind(s), sp = s.stop.bind(s); s.start = (at) => { window.__audio.started++; return st(at); }; s.stop = () => { window.__audio.stopped++; return sp(); }; return s; };
const handlers = new Set();
const ticket = (await (await fetch("/sync/v1/ticket", { method: "POST", headers: { authorization: "Bearer " + token } })).json()).data.ticket;
const ws = new Real("ws://" + location.host + "/sync/v1/ws?ticket=" + ticket);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("no live socket")); });
ws.onmessage = (e) => { let f; try { f = JSON.parse(e.data); } catch { return; } for (const h of handlers) h(f); };
const client = {
  call,
  changes: { subscribe: (l) => { const t = setInterval(l, 700); return () => clearInterval(t); } },
  session: { read: (k) => (k === "me" ? { id: me } : null), subscribe: () => () => {} },
  frames: { subscribe: (l) => { handlers.add(l); return () => handlers.delete(l); }, send: (f) => { ws.send(JSON.stringify(f)); return true; } },
};
const clock = { now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } };
const el = document.getElementById("app");
// the view "huddle" is what a press on Huddle gives; a reload has none and starts nothing (again.test.ts holds that)
window.__surface = mount(el, { id: thread, view: q.get("view") || "huddle", theme: q.get("theme") || "light", data: createLiveProvider(client, maps, clock), onAction: () => {}, onOpen: (t) => { window.__opened = t; }, speechSocket: (u, p) => new window.WebSocket(u, p), now: clock.now, later: clock.later });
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

for (const view of ["huddle", "voice"] as const) test(`chromium, ${view}: I talk, the agent answers out loud, I talk over it, and leaving asks for notes`, { timeout: 300_000, skip }, async () => {
  const voice = view === "voice";
  assert.ok(pw !== null && exe !== "", "playwright-core and a full Chromium are installed");
  const el = elevenlabs();
  const asked: string[] = [];
  const model = scriptedModel(async function* (input) {
    const body = input.trigger?.body ?? "";
    asked.push(body);
    if (/how many calls/i.test(body)) yield { type: "text", text: "Twelve this week. That is two more than last week. The clinic list brought most of them." };
  });
  const d = await boot(seededDir(), model, { vault: undefined, seams: { fetch: el.fetch } });
  const api = as(d);
  const bundle = await build({ stdin: { contents: ENTRY, resolveDir: HERE, loader: "ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", logLevel: "silent" });
  const css = ["../tokens.css", "huddle.css"].map((f) => fs.readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
  const PAGE = `<!doctype html><meta charset="utf-8"><style>${css} html,body,#app{margin:0;height:100%}</style><body><div id="app"></div><script type="module">${bundle.outputFiles[0]!.text.replaceAll("</script", "<\\/script")}</script>`;
  const browser = await pw!.chromium.launch({ executablePath: exe, args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,PrivateNetworkAccessChecks,BlockInsecurePrivateNetworkRequests"] });
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Dex", "You help the team.");
    const keys = await api(d.token, "vault.folders.create", { idempotencyKey: "v-ai", name: "AI accounts", scope: "shared" });
    const acct = await api(d.token, "providers.add", { idempotencyKey: "v-acct", providerKey: "anthropic", connection: "api_key", apiKey: `${API_KEY}A`, name: "Team AI", scope: "shared", folderId: keys.data.folder!.id });
    await api(d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: acct.data.provider!.handle }, idempotencyKey: "v-upd" });
    assert.equal((await api(d.token, "talk.space.connect", { provider: "elevenlabs", fields: [{ key: "api_key", value: EL_KEY, secret: true }], idempotencyKey: "el-space" })).status, 200);
    const ana = await join(d, "ana");
    const thread = (await api(ana.token, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "talk-chat" })).data.thread!.threadId as string;
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(`${d.url}/__huddle/**`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
    await page.goto(`${d.url}/__huddle/page.html?token=${ana.token}&me=${ana.personId}&thread=${thread}&view=${view}`);
    type W = { __sockets: number; __hear(kind: string, text: string): void; __audio: { started: number; stopped: number }; __opened?: { kind: string } };
    const body = (): Promise<string> => page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
    await page.waitForFunction(() => (window as unknown as W).__sockets === 1, null, { timeout: 30_000 }).catch(async (e) => { console.log("DEBUG", await body(), errors, hostLog(d).split("\n").filter((l) => /talk|huddle/.test(l)).slice(-6)); throw e; });
    await page.waitForTimeout(100);
    assert.ok((await page.evaluate(() => (window as unknown as { __calls: string[] }).__calls)).includes("huddles.beat"), "the page says it is still here");

    await page.evaluate(() => (window as unknown as W).__hear("committed_transcript", "How many calls did we book?"));
    await waitFor(async () => (el.spoken.length >= 3 ? true : null), 60_000, () => `asked ${JSON.stringify(asked)} spoken ${JSON.stringify(el.spoken)} page errors ${errors.join()} log ${hostLog(d).slice(-1500)}`);
    await page.waitForFunction(() => (window as unknown as W).__audio.started > 0, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.body.innerText.includes("Twelve this week"), null, { timeout: 10_000 });
    const shown = await body();
    if (voice) assert.equal(await page.locator('.hd.vo .ph[aria-label="Dex"]').count(), 1, "the one agent stands there, under its name");
    else assert.match(shown, /Dex/, "the agent is shown by name");
    assert.doesNotMatch(shown, /agt_|usr_/, "no id is shown to a person");
    await page.evaluate(() => (window as unknown as W).__hear("partial_transcript", "hold on a second"));
    await page.waitForFunction(() => (window as unknown as W).__audio.stopped > 0, null, { timeout: 5_000 });
    if (voice) assert.ok((await page.locator(".hd-cap .un").first().textContent({ timeout: 5_000 }))!.length > 0, "what it did not get to say goes pale");

    // the room is read again after a change: still no id, and I am still "You"
    await page.waitForTimeout(1600);
    assert.doesNotMatch(await body(), /agt_|usr_/, "no id after a refresh");
    await page.waitForTimeout(500);
    if (SHOTS && voice) await page.screenshot({ path: `${SHOTS}/voice-talking-light.png` });
    if (SHOTS && !voice) {
      await page.screenshot({ path: `${SHOTS}/huddle-talking-light.png` });
      await page.evaluate(() => (window as unknown as { __surface: { update(x: unknown): void } }).__surface.update({ theme: "dark" }));
      await page.setViewportSize({ width: 420, height: 800 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${SHOTS}/huddle-talking-dark-420.png` });
      await page.click('[data-ha="voices"]');
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${SHOTS}/huddle-voices-dark-420.png` });
      await page.click('[data-ha="back"]');
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    await page.click(voice ? '[data-k="end"]' : '[data-ha="leave"]');
    await waitFor(async () => (asked.some((b) => /huddle is over/.test(b)) ? true : null), 40_000, () => `asked ${JSON.stringify(asked)}`);
    await page.waitForFunction((v) => document.body.innerText.includes(v ? "Talk ended" : "Huddle ended"), voice, { timeout: 10_000 });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/huddle-ended-light.png` });
    if (!voice) await page.click('[data-ha="chat"]'); // voice goes back to the chat by itself
    assert.equal(await page.evaluate(() => (window as unknown as W).__opened?.kind), "chat");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await stop(d);
  }
});
