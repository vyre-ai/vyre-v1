// @tsx
// ENTER, FAR FROM THE SERVER. Every trip takes 250 ms longer (a Mac in Thailand, a server in Europe or the US). A person types on Home and presses Enter:
// the chat must be on screen with their words at once, before the server has said anything, the answer must follow after about one trip, and one message
// must ask the server only a few things. An open, quiet chat asks nothing.
import test from "node:test";
import "./support/dev-license.ts"; // a message is taken only in a licensed Space; a development build takes this
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeBundle } from "../client/src/crypto/keys.ts";
import { holdKeyOnOwnNode } from "../client/src/gateway/local-key.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { ownAgent } from "../fixtures/own-agent.ts";
import { API_KEY, boot, scriptedModel, stop } from "./support/eco-live.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const LINK = { latency: 250, downloadThroughput: (24 * 1_000_000) / 8, uploadThroughput: 625_000 };
/** milliseconds from Enter; the words need no trip, the answer needs one and the stand-in AI takes no time */
const WORDS_MS = 100;
const ANSWER_MS = 1200;
const ASKS = 5;

test("far away: Enter on Home opens the chat at once and asks little", async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return void t.skip("VYRE_APP_DIST required for production browser evidence");
  const pw = await import("playwright-core");
  const exe = process.env["CHROME_BIN"] || pw.chromium.executablePath();
  assert.ok(fs.existsSync(exe), `a browser is required at ${exe}`);
  const fresh = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-far-")));
  t.after(() => fs.rmSync(fresh, { recursive: true, force: true }));
  let turn = 0;
  const d = await boot(fresh, scriptedModel(async function* () { yield { type: "text", text: `Answer number ${++turn}.` }; }), {
    appDir: path.resolve(dist),
    config: loadConfig(["--data-dir", fresh, "--port", "0", "--space", "spc_far", "--space-name", "Northwind"], {}, "1.2.3"),
  });
  const browser = await pw.chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  try {
    const PASSWORD = "far link password 4417";
    const code = /claim\/([^#]+)/.exec(d.claim!.url)![1]!;
    const spaceId = /s=([^&]+)/.exec(d.claim!.url)![1]!;
    const made = await makeBundle(PASSWORD, "far-recovery-code-1", { spaceId });
    const claimed = await fetch(`${d.url}/v1/identity/claim_owner`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code, spaceId, displayName: "Ilian Ibarra", username: "ilian", password: PASSWORD, deviceName: "perf", deviceClass: "desktop",
        keys: { personKeyByPassword: made.personKeyByPassword, personKeyByRecovery: made.personKeyByRecovery, publicKey: made.publicKey, privateKeyWrapped: made.privateKeyWrapped, spaceKeys: made.spaceKeys ?? [] },
      }),
    });
    assert.equal(claimed.status, 200, await claimed.clone().text());
    const token = ((await claimed.json()) as Any).data.session.token as string;
    assert.equal(await holdKeyOnOwnNode(d.url, token, made.personKey), true);
    let n = 0;
    const call = async (cap: string, input: Record<string, unknown>): Promise<Any> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ idempotencyKey: `far-${cap}-${++n}`, ...input }),
      });
      const j = (await r.json()) as Any;
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(j).slice(0, 300)}`);
      return j.data;
    };
    for (const flow of ["team", "personal", "member"]) await call("spaces.onboarding.seen", { flow });
    const me = (await call("identity.whoami", {})).principal.id as string;
    await ownAgent(call);
    const { provider } = await call("providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: API_KEY, scope: "mine" });
    await call("providers.set_space_use", { providerId: provider.id, allow: true });
    const marker = (await call("spaces.get", {})).space.fingerprint as string;
    const session = {
      baseUrl: d.url, token, personId: me, marker,
      def: { spaceId, name: "Northwind", kind: "team", address: d.url, role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind", skinDefault: "system", starred: true, needsYou: false, console: true, terminal: false, counts: {}, dots: {} },
    };

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await ctx.addInitScript((s: unknown) => {
      if (!localStorage.getItem("vyre.session.v1"))
        localStorage.setItem("vyre.session.v1", JSON.stringify({ sessions: { [(s as Any).baseUrl]: s } }));
    }, session);
    await ctx.addInitScript("window.__name = window.__name || ((f) => f); addEventListener('keydown', (e) => { if (e.key === 'Enter') window.__t0 = performance.now(); }, true);");
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, ...LINK });
    let zero = Date.now();
    let log: string[] = [];
    cdp.on("Network.eventSourceMessageReceived", (e: Any) => console.log(`FAR-EV ${Date.now() - zero} ${e.eventName} ${String(e.data).slice(0, 160)}`));
    // an app exported without the server registry hash is refused the live socket and falls back to polling, which would count questions the product never asks
    let frames = 0;
    page.on("websocket", (w) => w.on("framereceived", () => frames++));
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (!u.pathname.startsWith("/v1/") || r.method() === "OPTIONS") return;
      log.push(`${String(Date.now() - zero).padStart(5)} ${u.pathname.slice(4).replaceAll("/", ".")}`);
    });
    const quiet = async (): Promise<void> => {
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch((e: unknown) => console.log(`FAR-BUSY ${String(e).slice(0, 80)}`));
      await page.waitForTimeout(1500);
    };
    /** how long after Enter the words show outside the box they were typed in */
    const seen = async (words: string, after = -1): Promise<number> =>
      (await (await page.waitForFunction(
        ({ text, after }: { text: string; after: number }) =>
          Array.from(document.querySelectorAll("body *")).some(
            (e) => e.childElementCount === 0 && (after < 0 ? e.textContent!.trim() === text : Number(/^Answer number (\d+)\.$/.exec(e.textContent!.trim())?.[1] ?? 0) > after) && !["INPUT", "TEXTAREA", "SCRIPT"].includes(e.tagName) && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden",
          ) && performance.now() - (window as Any).__t0,
        { text: words, after },
        { timeout: 20_000, polling: "raf" },
      )).jsonValue()) as number;
    const results: Record<string, { words: number; answer: number; asks: number; left: number[] }> = {};
    const say = async (key: string, words: string): Promise<void> => {
      const box = page.locator(".x7-field:visible").first();
      await box.click();
      await box.fill(words);
      await quiet(); // the reads that typing starts are not the message's own
      zero = Date.now();
      log = [];
      console.log(`FAR-TURN before ${key} ${turn}`);
      const before = turn; // read now: the AI is asked before the first await returns
      // once the words are on screen they stay: every time they leave again is kept, in ms after Enter
      await page.evaluate((text: string) => {
        const w = window as Any;
        w.__left = [];
        w.__first = 0;
        w.__watch = (w.__watch ?? 0) + 1;
        const mine = w.__watch;
        let on = false;
        let gone = 0;
        let went = 0;
        // looked at once for each picture the browser draws: what is taken down and put back between two pictures was never off the screen
        const look = (): void => {
          if (w.__watch !== mine) return;
          const now = Array.from(document.querySelectorAll("body *")).some((e) => e.childElementCount === 0 && e.textContent!.trim() === text && !["INPUT", "TEXTAREA", "SCRIPT"].includes(e.tagName) && e.getClientRects().length > 0);
          if (on && !now) went = performance.now();
          if (!now && went) gone++;
          // one picture between two screens is not seen; more than that is a blink
          if (now && gone > 1) w.__left.push(Math.round(went - w.__t0));
          if (now) [gone, went] = [0, 0];
          if (now && !w.__first) w.__first = performance.now() - w.__t0;
          on = now;
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }, words);
      await box.press("Enter");
      const [at, answered] = await Promise.all([seen(words).catch((e: unknown) => { console.log("FAR-WAIT words"); throw e; }), seen("", before).catch((e: unknown) => { console.log(`FAR-WAIT answer after ${before}`); throw e; })]).catch(async (e: unknown) => {
        console.log(`FAR-FAIL turn ${turn} ${(await page.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 900)}`);
        throw e;
      });
      await page.waitForTimeout(1500);
      results[key] = { words: Math.round((await page.evaluate(() => (window as Any).__first as number)) || at), answer: Math.round(answered), asks: log.length, left: await page.evaluate(() => (window as Any).__left as number[]) };
      assert.equal(await page.getByText(words, { exact: true }).last().isVisible(), true, `${key}: the words are gone at the end`);
      console.log(`FAR ${key} ${JSON.stringify(results[key])}\n${log.join("\n")}`);
      log = [];
      await page.waitForTimeout(6000);
      console.log(`FAR-IDLE ${key} ${log.length} in 6 s: ${log.join(" | ")}`);
      await page.waitForTimeout(15_000);
      log = [];
      await page.waitForTimeout(6000);
      console.log(`FAR-SETTLED ${key} ${log.length} in 6 s: ${log.join(" | ")}`);
    };
    const home = async (): Promise<void> => {
      await page.goto(`${d.url}/v2/`, { waitUntil: "commit" });
      await page.locator(".x7-field:visible").first().waitFor({ timeout: 40_000 });
      await quiet();
    };

    await home();
    await say("first", "Where are we with the harbour");
    assert.ok(frames > 0, "the live socket said nothing: export the app with EXPO_PUBLIC_VYRE_REGISTRY_HASH (see .github/workflows/shots.yml)");
    await home();
    await say("again", "And the spring orders");
    for (const [key, r] of Object.entries(results)) {
      assert.deepEqual(r.left, [], `${key}: the words left the screen again, at these ms after Enter`);
      assert.ok(r.words <= WORDS_MS, `${key}: the words showed after ${r.words} ms`);
      assert.ok(r.answer <= ANSWER_MS, `${key}: the answer showed after ${r.answer} ms`);
      assert.ok(r.asks <= ASKS, `${key}: ${r.asks} questions for one message`);
    }
  } finally {
    await browser.close();
    await stop(d);
  }
});
