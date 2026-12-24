// A new company from an empty Vyre to its first answer, in a real browser on the real web export: setup asks for the license code, "Later" leaves a line on Home,
// a message sent meanwhile is told why, and after the code it is answered once. The license service and the model are local stand-ins; the screens are the product's.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../host/src/platform/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import { createLicenseSend } from "../host/src/license-client.ts";
import { createService } from "../services/license/src/service.ts";
import { createHandler } from "../services/license/src/handler.ts";
import { openStore } from "../services/license/src/store.ts";
import { publicOfSeed } from "../services/license/src/keys.ts";
import { vendor } from "../fixtures/model-vendor.ts";
import { claimOnEdge, edge } from "../apps/app/tests/real-app-harness.test.ts";
import { browserOrSkip } from "./support/mail-browser.ts";

const PASSWORD = "correct horse battery 9";
const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
const pick = <T>(o: unknown, ...keys: string[]): T => keys.reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as T;

test("a new company is asked for its license code in setup, can leave it for later, and gets its first answer after entering it", { timeout: 240_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-license-first-"));
  const seed = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const service = createService({ store: openStore(path.join(dir, "svc.sqlite")), clock: { now: () => Date.now() }, signingSeed: seed, limits: { perAddress: 500, perCode: 500, windowMs: 1000 } });
  const handler = createHandler({ service, adminToken: "a".repeat(40), trustProxy: false, log: () => {}, now: () => Date.now() });
  const srv = http.createServer((q, s) => void handler(q, s));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const svc = `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string }).url ?? u);
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const data = path.join(dir, "space");
  const d = await startDaemon({
    config: loadConfig(["--data-dir", data, "--port", "0", "--space", "spc_lic", "--space-name", "Fresh Co", "--space-kind", "team"], {}, "2.0.0"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "linux", hostname: "lic", free: 80e9, commands: { [`findmnt -n -o SOURCE --target ${data}`]: { stdout: "/dev/mapper/vyre\n" }, "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" }, "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" } } }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') }),
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async () => KEY, signRs256: async () => "" },
    license: { build: { kind: "development", vyreKey: publicOfSeed(seed), licenseUrl: svc }, send: createLicenseSend({ baseUrl: svc, fetch: (u, i) => realFetch(u, i) }), env: {} },
  });
  const web = await edge(env.dist, d.url);
  const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const broke: string[] = [];
    page.on("pageerror", (e) => broke.push(e.message));
    const sees = (text: string): Promise<void> => page.getByText(text).first().waitFor().catch(async (e) => { if (process.env["SHOT"]) await page.screenshot({ path: process.env["SHOT"] }); throw e; });

    await page.goto(claimOnEdge(d.claim!.url, web.origin).replace("/claim/", "/v2/claim/"));
    for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await page.locator(`[data-k=${k}]`).fill(value);
    await page.locator("[data-a=cgo]").click();
    await page.locator("[data-a=csaved]").click();

    // setup asks for the code by itself, and "Later" leaves a line on Home
    await page.locator("[data-k=lcode]").waitFor();
    await page.locator("[data-a=lic-later]").click();
    await page.goto(`${web.origin}/v2`);
    await sees("Enter your license code");

    // meanwhile: an AI account and a first message, which is told why nobody answers
    const call = async (token: string | null, cap: string, input: unknown): Promise<unknown> => {
      const r = await realFetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
      const body = (await r.json()) as { data?: unknown };
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body)}`);
      return body.data;
    };
    const token = pick<string>(await call(null, "identity.sign_in", { username: "olivia", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" }), "session", "token");
    const unlock = await realFetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }) });
    assert.equal(unlock.status, 204);
    const provider = await call(token, "providers.add", { idempotencyKey: "lic-provider", providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" });
    await call(token, "providers.set_space_use", { idempotencyKey: "lic-use", providerId: pick<string>(provider, "provider", "id"), allow: true });
    await page.goto(`${web.origin}/v2`);
    await page.getByPlaceholder("Ask anyone, or start anything").fill("Good morning");
    await page.getByPlaceholder("Ask anyone, or start anything").press("Enter");
    await sees("Vyre license");
    assert.equal(v.requests.length, 0, "no model call without a license");
    const talk = page.url();

    // the code, on the screen setup showed
    v.script.push({ text: "Good morning, Olivia." });
    await page.goto(`${web.origin}/v2/start`);
    await page.locator("[data-k=lcode]").fill(service.issue({ customer: "Fresh Co", seats: 5 }).code);
    await page.locator("[data-a=lic-go]").click();
    await sees("Your license is active.");
    await page.locator("[data-a=lic-next]").click();

    await page.goto(talk);
    await sees("Good morning, Olivia.");
    // the other model call is memory reading the chat: only a reply is offered tools
    assert.equal(v.requests.filter((r) => JSON.stringify(r).includes("tools")).length, 1, "the waiting message is answered once");
    assert.deepEqual(broke, [], "no page errors");
  } finally {
    await browser.close();
    web.close();
    srv.close();
    v.close();
    globalThis.fetch = realFetch;
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
