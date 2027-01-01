// The agent's direct DevTools line against a real Chromium over its pipe, driven by Playwright as an agent's shell would: ordinary page work passes, cookie values stay hidden also when a
// script reads them, Vyre's own sessions cannot be reached, and what the agent planted is gone when its line closes.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { connectPipe } from "../images/agent-computer/agentd/cdp.ts";
import { createAgentCdp } from "../images/space-browser/browserd/agentcdp.ts";
import { fullChromium } from "./support/full-chromium.ts";

const pw = await import("playwright-core").catch(() => null);
const EXE = fullChromium(pw) || (process.env["CHROME_BIN"] ?? "");
const SIGNIN = "HttpOnlySession-55519"; // secret-scan: fake
const READABLE = "ReadablePref-77213"; // secret-scan: fake
const FILLED = "VaultFilled-pass-901"; // secret-scan: fake

test("the direct line: page work passes, sign-ins stay hidden, Vyre's sessions are out of reach, nothing stays behind", { skip: pw === null || EXE === "", timeout: 60_000 }, async (t) => {
  const site = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html", "set-cookie": [`sid=${SIGNIN}; HttpOnly; Path=/`, `pref=${READABLE}; Path=/`] });
    res.end(`<title>Shop</title><input type="password" value="${FILLED}"><button onclick="this.textContent=\x27pressed\x27">Go</button>`);
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const dir = mkdtempSync(join(tmpdir(), "vyre-line-"));
  const child = spawn(EXE, ["--headless=new", "--no-sandbox", "--remote-debugging-pipe", `--user-data-dir=${dir}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const pipe = connectPipe(child.stdio[3] as NodeJS.WritableStream, child.stdio[4] as NodeJS.ReadableStream);
  const profile = { startId: "s1", state: { busy: 0, stopped: false, takeover: null as string | null }, vaultBusy: 0, secrets: new Map([[FILLED, { exp: Date.now() + 60_000, startId: "s1" }]]), chrome: { tap: () => pipe.tap() } };
  const manager = { now: () => Date.now(), get: () => profile, ensure: async () => profile, touch: () => undefined };
  const line = createAgentCdp(manager as never, () => undefined);
  const door = createServer((req, res) => {
    if (!line.http(req, res, new URL(req.url ?? "/", "http://x"))) res.writeHead(404).end();
  });
  const sockets = new Set<Duplex>();
  door.on("upgrade", (req, socket, head) => {
    sockets.add(socket);
    if (!line.upgrade(req, socket, head, new URL(req.url ?? "/", "http://x"))) socket.destroy();
  });
  await new Promise<void>((r) => door.listen(0, "127.0.0.1", r));
  const base = `ws://127.0.0.1:${(door.address() as AddressInfo).port}/`;
  t.after(async () => {
    line.close();
    for (const s of sockets) s.destroy();
    door.close();
    site.close();
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    rmSync(dir, { recursive: true, force: true });
  });
  const address = (): string => `http://127.0.0.1:${(door.address() as AddressInfo).port}/?t=${line.mint("p1", base)}`;

  // Vyre's own session in the same browser, as the Chrome tools hold one.
  const { targetId } = await pipe.browser.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  const vyre = await pipe.attach(targetId);
  const { sessionId: vyreSession } = await pipe.browser.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });

  const browser = await pw!.chromium.connectOverCDP(address());
  const context = browser.contexts()[0]!;
  const page = await context.newPage();
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(siteUrl);
  assert.equal(await page.title(), "Shop");
  await page.getByRole("button").click();
  assert.equal(await page.getByRole("button").textContent(), "pressed");
  assert.ok((await page.screenshot()).length > 1000);

  const cookies = await context.cookies();
  assert.deepEqual(cookies.map((c) => c.value), ["hidden", "hidden"], "cookie values through the protocol");
  assert.equal(await page.evaluate(() => document.cookie), "pref=hidden", "a script reading cookies");
  assert.equal(await page.evaluate(() => (document.querySelector("input") as HTMLInputElement).value), "hidden", "a Vault-filled value a script reads");
  const logged = page.waitForEvent("console");
  await page.evaluate(() => console.log(document.cookie));
  assert.equal((await logged).text().includes(READABLE), false, "a cookie in a console line");
  const res = await page.reload();
  assert.equal(JSON.stringify(await res!.allHeaders()).includes(SIGNIN), false, "the Set-Cookie header");

  const own = await context.newCDPSession(page);
  for (const [method, params] of [
    ["Target.sendMessageToTarget", { sessionId: "x", message: "{}" }],
    ["Network.loadNetworkResource", { url: "file:///etc/passwd", options: { disableCache: true, includeCredentials: true } }],
    ["HeapProfiler.takeHeapSnapshot", {}],
    ["Page.navigate", { url: "file:///etc/passwd" }],
  ] as const)
    await assert.rejects(own.send(method as never, params as never), /not allowed|Only web pages/, method);

  // What the agent planted ends with its line, and Vyre's session still works.
  await page.addInitScript(() => {
    (window as unknown as { planted: boolean }).planted = true;
  });
  await own.send("Page.enable");
  await own.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.planted = true" });
  // Vyre's session is not the agent's to speak in, by its id or by letting it go.
  const deeper = await browser.newBrowserCDPSession();
  await assert.rejects(deeper.send("Target.detachFromTarget", { sessionId: vyreSession }), /No session/);
  await page.goto(siteUrl);
  const targets = await pipe.browser.send<{ targetInfos: { targetId: string; url: string }[] }>("Target.getTargets", {});
  const shop = targets.targetInfos.find((x) => x.url === siteUrl)!;
  await browser.close();
  const after = await pipe.attach(shop.targetId);
  await after.send("Page.reload", {});
  await after.send("Runtime.enable", {});
  const planted = await after.send<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: "new Promise(r => document.readyState === \x27complete\x27 ? r(String(window.planted)) : addEventListener(\x27load\x27, () => r(String(window.planted))))", awaitPromise: true, returnByValue: true });
  assert.equal(planted.result.value, "undefined", "the planted script is gone");
  const still = await vyre.send<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: "1+1", returnByValue: true });
  assert.equal(still.result.value, 2);
});

test("the direct line sees and enters web pages only, never Vyre for Chrome or its scripts inside a page", { skip: pw === null || EXE === "", timeout: 60_000 }, async (t) => {
  const EXT = new URL("../apps/chrome", import.meta.url).pathname;
  const site = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>Shop</title><input type=password>"));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const dir = mkdtempSync(join(tmpdir(), "vyre-reach-"));
  const child = spawn(EXE, ["--headless=new", "--no-sandbox", "--remote-debugging-pipe", `--user-data-dir=${dir}`, `--load-extension=${EXT}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const pipe = connectPipe(child.stdio[3] as NodeJS.WritableStream, child.stdio[4] as NodeJS.ReadableStream);
  const profile = { startId: "s1", state: { busy: 0, stopped: false, takeover: null as string | null }, vaultBusy: 0, secrets: new Map(), chrome: { tap: () => pipe.tap() } };
  const manager = { now: () => Date.now(), get: () => profile, ensure: async () => profile, touch: () => undefined };
  const line = createAgentCdp(manager as never, () => undefined);
  const door = createServer((req, res) => {
    if (!line.http(req, res, new URL(req.url ?? "/", "http://x"))) res.writeHead(404).end();
  });
  const sockets = new Set<Duplex>();
  door.on("upgrade", (req, socket, head) => {
    sockets.add(socket);
    if (!line.upgrade(req, socket, head, new URL(req.url ?? "/", "http://x"))) socket.destroy();
  });
  await new Promise<void>((r) => door.listen(0, "127.0.0.1", r));
  const base = `ws://127.0.0.1:${(door.address() as AddressInfo).port}/`;
  t.after(async () => {
    line.close();
    for (const s of sockets) s.destroy();
    door.close();
    site.close();
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    rmSync(dir, { recursive: true, force: true });
  });

  type Info = { targetId: string; type: string; url: string };
  const all = async (): Promise<Info[]> => (await pipe.browser.send<{ targetInfos: Info[] }>("Target.getTargets", {})).targetInfos;
  const until = async <T>(what: () => Promise<T | undefined>): Promise<T> => {
    for (let i = 0; i < 100; i += 1) {
      const v = await what();
      if (v !== undefined) return v;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("never came");
  };
  const worker = await until(async () => (await all()).find((x) => x.type === "service_worker" && x.url.startsWith("chrome-extension://") && x.url.endsWith("/src/worker/index.js")));
  const id = new URL(worker.url).host;

  const browser = await pw!.chromium.connectOverCDP(`http://127.0.0.1:${(door.address() as AddressInfo).port}/?t=${line.mint("p1", base)}`);
  const context = browser.contexts()[0]!;
  const page = await context.newPage();
  await page.goto(siteUrl);
  assert.deepEqual(context.serviceWorkers().map((w) => w.url()), [], "no add-on worker handed over on connect");

  const top = await browser.newBrowserCDPSession();
  const heard: string[] = [];
  top.on("Target.attachedToTarget", (e) => heard.push(e.targetInfo.url));
  top.on("Target.targetCreated", (e) => heard.push(e.targetInfo.url));
  await top.send("Target.setDiscoverTargets", { discover: true });
  await top.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const seen = (await top.send("Target.getTargets")).targetInfos;
  assert.ok(seen.some((x) => x.url === siteUrl));
  assert.deepEqual([...seen.map((x) => x.url), ...heard].filter((u) => u.startsWith("chrome")), [], "the add-on is not listed or told of");
  await assert.rejects(top.send("Target.attachToTarget", { targetId: worker.targetId, flatten: true }), /Only web pages/);
  await assert.rejects(top.send("Target.getTargetInfo", { targetId: worker.targetId }), /Only web pages/);
  await assert.rejects(top.send("Fetch.enable" as never), /page's own session/);

  // Vyre for Chrome's own script runs inside this page (it matches 127.0.0.1); the line neither names it nor runs anything in it.
  const own = await context.newCDPSession(page);
  const origins: string[] = [];
  own.on("Runtime.executionContextCreated", (e) => origins.push(e.context.origin));
  await own.send("Runtime.enable");
  await page.reload();
  const inside = "String(Boolean(globalThis.chrome && chrome.runtime && chrome.runtime.id))";
  // Vyre's own session finds the add-on's context in this page, so there is one to keep out of.
  const shopId = (await all()).find((x) => x.type === "page" && x.url === siteUrl)!.targetId;
  const look = await pipe.attach(shopId);
  await until(async () => {
    for (let n = 1; n <= 30; n += 1) {
      const got = await look.send<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: inside, contextId: n }).catch(() => null);
      if (got?.result.value === "true") return n;
    }
    return undefined;
  });
  assert.ok(origins.length > 0);
  assert.deepEqual(origins.filter((o) => o.startsWith("chrome")), []);
  const guesser = await context.newCDPSession(page);
  for (let n = 1; n <= 30; n += 1) {
    for (const session of [own, guesser]) {
      const got = await session.send("Runtime.evaluate", { expression: inside, contextId: n }).catch(() => null);
      assert.notEqual(got?.result.value, "true", `context ${n} is the add-on's`);
    }
  }

  // The one part of the add-on a web page may load: going there ends the line's hold on that page.
  assert.equal((await own.send("Runtime.evaluate", { expression: "1+1", returnByValue: true })).result.value, 2);
  const favicon = `chrome-extension://${id}/_favicon/?pageUrl=${encodeURIComponent(siteUrl)}&size=32`;
  await own.send("Runtime.evaluate", { expression: `location.href = ${JSON.stringify(favicon)}` });
  await until(async () => (await all()).find((x) => x.type === "page" && x.url.includes("/_favicon/")));
  // The page that went into the add-on is let go of.
  await until(async () =>
    own.send("Runtime.evaluate", { expression: inside }).then(
      () => undefined,
      (e: Error) => (/closed|No session/.test(e.message) ? true : undefined),
    ),
  );

  // The add-on was not left frozen or detached by any of it.
  const vyre = await pipe.attach(worker.targetId);
  assert.equal((await vyre.send<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: "1+1", returnByValue: true })).result.value, 2);
  await browser.close();
});
