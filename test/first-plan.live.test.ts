// A new company that has a Claude or ChatGPT plan and no API key: the first screen offers the plan sign-in, and the press leads to the AI accounts page where it is, in a real browser on the real web export.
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

test("a new company with only a plan finds the sign-in from its first screen", { timeout: 240_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-plan-first-"));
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: process.env["SHOT_DARK"] ? "dark" : "light" });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const broke: string[] = [];
    page.on("pageerror", (e) => broke.push(e.message));
    const sees = (text: string): Promise<void> => page.getByText(text).first().waitFor().catch(async (e) => { if (process.env["SHOT"]) await page.screenshot({ path: process.env["SHOT"] }); throw e; });

    await page.goto(claimOnEdge(d.claim!.url, web.origin).replace("/claim/", "/v2/claim/"));
    for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await page.locator(`[data-k=${k}]`).fill(value);
    await page.locator("[data-a=cgo]").click();
    await page.locator("[data-a=csaved]").click();

    await page.locator("[data-k=lcode]").waitFor();
    await page.locator("[data-a=lic-later]").click();
    await page.locator("[data-k=goal]").fill("Keep the customer list tidy");
    await page.locator("[data-a=send]").click();
    await page.locator("[data-a=aiplan]").waitFor();
    if (process.env["SHOT"]) await page.screenshot({ path: `${process.env["SHOT"]}-first.png` });
    await page.locator("[data-a=aiplan]").click();
    await page.waitForURL(/\/v2\/w\/ai/);
    await page.waitForTimeout(3000);
    if (process.env["SHOT"]) await page.screenshot({ path: `${process.env["SHOT"]}-ai.png` });
    await sees("Sign in with Claude");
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
