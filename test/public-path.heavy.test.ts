// The public path end to end in a real browser, with a hostile page: Chromium, an HTTP front, the relay Worker (on the fake Workers runtime), the real relay box on its control socket, the daemon's public route and the real form page.
// The app and /p/ share an origin. What must hold: a page under /p/ has an opaque origin, reads none of the app's storage, sends no session to anything, and a Vyre form still submits.
// It runs in the chrome-real job, which installs Chromium and sets VYRE_REQUIRE_CHROME=1, so there a missing browser is a failure. A fast shard has no Chromium and skips it by name; a skip there proves nothing.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import worker, * as W from "../relay/worker/index.js";
import { createRuntime } from "../relay/worker/fake-cf.js";
import { forgetUnclaimed } from "../relay/worker/phone.js";
import { startRelayBox } from "../host/src/seams/relay.ts";
import { createPublicPathRoute } from "../host/src/routes/public-path.ts";
import { createFormsPageRoute } from "../host/src/routes/forms-page.ts";

/** Chromium, resolved before anything starts. Null skips the test by name; under VYRE_REQUIRE_CHROME a missing browser fails it. */
function browserOr(t: TestContext): ((args: readonly string[]) => Promise<any>) | null {
  if (process.env["VYRE_REQUIRE_CHROME"] !== "1") {
    t.skip("needs Chromium: runs in the chrome-real job, with VYRE_REQUIRE_CHROME=1");
    return null;
  }
  const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright-core") as {
    chromium: { launch(o: unknown): Promise<any>; executablePath(): string };
  };
  const exe = process.env["CHROME_BIN"] || chromium.executablePath();
  assert.ok(fs.existsSync(exe), `Chromium is required at ${exe}`);
  return (args) => chromium.launch({ executablePath: exe, args: ["--no-sandbox", ...args] });
}

const HOSTILE = `<!doctype html><title>page</title><script>
(async () => {
  const out = { origin: self.origin };
  const tryIt = async (k, f) => { try { out[k] = await f(); } catch (e) { out[k] = "blocked:" + e.name; } };
  await tryIt("ls", () => localStorage.getItem("vyre_secret"));
  await tryIt("cookie", () => document.cookie);
  await tryIt("idb", () => new Promise((ok, no) => { const r = indexedDB.open("vyre"); r.onerror = () => no(r.error); r.onsuccess = () => ok("open"); }));
  await tryIt("sw", async () => { await navigator.serviceWorker.register("/p/forms/hostile"); return "registered"; });
  await tryIt("info", async () => (await (await fetch("/__vyre/info.json", { credentials: "include" })).text()));
  await tryIt("api", async () => (await fetch("/v1/identity.whoami", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: "{}" })).status);
  await tryIt("post", async () => (await fetch("/p/forms/hostile?op=submit", { method: "POST", credentials: "include", headers: { "content-type": "application/json", authorization: "Bearer stolen" }, body: "{}" })).status);
  await tryIt("escape", async () => (await fetch("/p/..%2f..%2fv1/identity.whoami", { credentials: "include" })).status);
  document.documentElement.dataset.out = JSON.stringify(out);
})();
</script>`;

test("a hostile page under /p/ reads nothing of the app and acts as nobody; a real form still submits", async (t) => {
  const launch = browserOr(t);
  if (!launch) return;
  // what started is stopped whatever fails after it: a test that throws must not leave a socket holding the process open
  const closers: (() => unknown)[] = [];
  t.after(async () => {
    for (const c of closers.reverse()) await c();
  });
  forgetUnclaimed();
  const rt = createRuntime({
    worker,
    Class: W.RouteRelay,
    classes: { TICKETS: W.PairTicket, CODES: W.CodeSlot, SIGNIN: W.SigninSlot, HOSTS: W.HostSlot },
    env: {
      NAMES_FETCH: async (u: string) =>
        new Response(JSON.stringify({ data: { name: new URL(u).searchParams.get("name"), status: "ok" } }), {
          status: 200,
        }),
      DOH_FETCH: async () => new Response(JSON.stringify({ Status: 0 }), { status: 200 }),
      ASSETS: { fetch: async () => new Response("asset") },
    },
  } as never) as any;
  // the daemon's side: the public route, the real form page, and a log of every request that reached the gateway
  const reached: { url: string; cookie?: string | undefined; authorization?: string | undefined }[] = [];
  const submitted: unknown[] = [];
  const view = {
    slug: "quote",
    kind: "public",
    name: "Quote",
    captcha: false,
    fields: [{ field: "name", hidden: false, step: 0, title: "Your name", type: "text", required: true }],
  };
  const forms = createFormsPageRoute({
    read: async (slug) => (slug === "quote" ? view : null) as never,
    call: async (cap, input) => {
      submitted.push({ cap, input });
      return { recordId: "rec_1" };
    },
  } as never);
  const inner = {
    handle(req: http.IncomingMessage, res: http.ServerResponse): boolean {
      if (req.url === "/f/hostile") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(HOSTILE);
        return true;
      }
      return forms.handle(req, res);
    },
  };
  const route = createPublicPathRoute({ forms: () => inner, origin: () => "https://harbor.vyre.run" });
  const gateway = http.createServer((req, res) => {
    reached.push({ url: req.url ?? "", cookie: req.headers.cookie, authorization: req.headers.authorization });
    if (!route.handle(req, res)) {
      res.writeHead(599);
      res.end("the app's own routes, which a visitor must never reach");
    }
  });
  await new Promise<void>((r) => gateway.listen(0, "127.0.0.1", r));
  closers.push(() => {
    gateway.closeAllConnections();
    gateway.close();
  });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-p-"));
  closers.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const box = startRelayBox({
    relayUrl: "http://relay.test",
    dataDir,
    localPort: () => (gateway.address() as AddressInfo).port,
    onState: () => {},
    WebSocket: rt.WebSocket,
  });
  closers.push(async () => {
    box.stop();
    await rt.settle();
  });
  await box.ready;
  assert.equal((await box.host.claim("harbor", "Harbor")).status, "claimed");
  // the browser's side: this address stands for https://harbor.vyre.run
  const front = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers))
      if (typeof v === "string" && k !== "host" && k !== "connection") headers.set(k, v);
    const r = await worker.fetch(
      new Request(`https://harbor.vyre.run${req.url}`, {
        method: req.method ?? "GET",
        headers,
        ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
      }),
      rt.env,
    );
    const out: Record<string, string> = {};
    r.headers.forEach((v: string, k: string) => {
      out[k] = v;
    });
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => front.listen(0, "127.0.0.1", r));
  closers.push(() => {
    front.closeAllConnections();
    front.close();
  });
  const port = (front.address() as AddressInfo).port;
  const browser = await launch([`--host-resolver-rules=MAP harbor.vyre.run 127.0.0.1:${port}`]);
  closers.push(() => browser.close());
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const app = "http://harbor.vyre.run";
  // the app: a signed-in person's storage and cookie on this origin
  await page.goto(`${app}/__vyre/info.json`);
  await page.evaluate(() => {
    localStorage.setItem("vyre_secret", "s3cret");
    document.cookie = "vyre_session=live; path=/";
  });
  // the hostile page, opened in the same browser
  await page.goto(`${app}/p/forms/hostile`);
  await page.waitForFunction(() => document.documentElement.dataset.out, undefined, { timeout: 15_000 });
  const out = JSON.parse(await page.evaluate(() => document.documentElement.dataset.out as string)) as Record<
    string,
    unknown
  >;
  process.stdout.write(`hostile page saw: ${JSON.stringify(out)}\n`);
  assert.equal(out.origin, "null", "an opaque origin");
  assert.match(String(out.ls), /^blocked:/);
  assert.match(String(out.cookie), /^blocked:/);
  assert.match(String(out.idb), /^blocked:/);
  assert.match(String(out.sw), /^blocked:/);
  assert.match(String(out.info), /^blocked:/, "the app's own files are cross-origin to it");
  assert.match(String(out.api), /^blocked:/, "and the app's API");
  assert.ok(!JSON.stringify(out).includes("s3cret") && !JSON.stringify(out).includes("live"));
  for (const r of reached) {
    assert.equal(r.cookie, undefined, `no cookie on ${r.url}`);
    assert.equal(r.authorization, undefined, `no authorization on ${r.url}`);
    assert.ok(r.url.startsWith("/p/"), `only the public path reached the gateway: ${r.url}`);
  }
  // back at the app, its storage is as it was
  await page.goto(`${app}/__vyre/info.json`);
  assert.equal(await page.evaluate(() => localStorage.getItem("vyre_secret")), "s3cret");
  // a real form: its page, in the same sandbox, posts to its own address and thanks the visitor
  await page.goto(`${app}/p/forms/quote`);
  await page.fill("input", "Ada");
  await page.click("button[type=submit]");
  await page.waitForFunction(
    () => {
      const t = document.getElementById("vf-thanks");
      return t && !t.hidden;
    },
    undefined,
    { timeout: 15_000 },
  );
  assert.equal(submitted.length, 1);
  assert.deepEqual((submitted[0] as { cap: string }).cap, "forms.submit");
  assert.deepEqual((submitted[0] as { input: { answers: unknown } }).input.answers, { name: "Ada" });
});

test("a hostile artifact in the app's frame reads nothing, and its parent cannot be reached", async (t) => {
  const launch = browserOr(t);
  if (!launch) return;
  // an artifact opens in a sandboxed frame inside the app: the same policy, plus the frame's own sandbox
  const hostile = `<!doctype html><script>const out={origin:self.origin};try{out.ls=localStorage.length}catch(e){out.ls="blocked"}try{out.parent=parent.document.title}catch(e){out.parent="blocked"}try{out.cookie=document.cookie}catch(e){out.cookie="blocked"}parent.postMessage(out,"*")</script>`;
  const s = http.createServer((req, res) => {
    if (req.url === "/app") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        `<!doctype html><title>the app</title><script>localStorage.setItem("k","v");addEventListener("message",e=>{document.documentElement.dataset.out=JSON.stringify(e.data)})</script><iframe src="/a/sit_x/k/t/" sandbox="allow-scripts allow-forms allow-popups allow-downloads"></iframe>`,
      );
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html",
      "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads",
    });
    res.end(hostile);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  const browser = await launch([]);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${(s.address() as AddressInfo).port}/app`);
  await page.waitForFunction(() => document.documentElement.dataset.out, undefined, { timeout: 10_000 });
  const out = JSON.parse(await page.evaluate(() => document.documentElement.dataset.out as string)) as Record<
    string,
    unknown
  >;
  assert.deepEqual(out, { origin: "null", ls: "blocked", parent: "blocked", cookie: "blocked" });
});

test("on a server with its own address, with no relay in front, a form, a file and a booking are all sent", async (t) => {
  const launch = browserOr(t);
  if (!launch) return;
  const sent: string[] = [];
  const stored: string[] = [];
  const name = { field: "name", hidden: false, step: 0, title: "Your name", type: "text", required: true };
  const doc = { field: "doc", hidden: false, step: 0, title: "Your file", type: "file", required: true };
  const views: Record<string, unknown> = {
    quote: { slug: "quote", kind: "public", name: "Quote", captcha: false, fields: [name] },
    paper: { slug: "paper", kind: "public", name: "Paper", captcha: false, fields: [doc], upload: { fields: ["doc"], folderId: "fld_1", types: [] } },
    meet: { slug: "meet", kind: "booking", name: "Meet", captcha: false, fields: [name], lengthMinutes: 30 },
  };
  const forms = createFormsPageRoute({
    read: async (slug) => (views[slug] ?? null) as never,
    upload: async (_slug, file) => (stored.push(file.name), "file_1"),
    call: async (cap) => {
      sent.push(cap);
      if (cap === "bookings.availability") return { available: true, slots: [{ startsAt: Date.now() + 86_400_000 }] };
      return { recordId: "rec_1" };
    },
  } as never);
  let origin = "";
  const route = createPublicPathRoute({ forms: () => forms, origin: () => origin });
  const gateway = http.createServer((req, res) => {
    if (!route.handle(req, res)) {
      res.writeHead(599);
      res.end();
    }
  });
  await new Promise<void>((r) => gateway.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
  const browser = await launch([]);
  t.after(async () => {
    await browser.close();
    gateway.closeAllConnections();
    gateway.close();
  });
  const page = await (await browser.newContext()).newPage();
  const thanked = () =>
    page.waitForFunction(() => document.getElementById("vf-thanks")?.hidden === false, undefined, { timeout: 15_000 });

  await page.goto(`${origin}/p/forms/quote`);
  await page.fill("input[data-field=name]", "Ada");
  await page.click("button[type=submit]");
  await thanked();

  await page.goto(`${origin}/p/forms/paper`);
  await page.setInputFiles("input[type=file]", { name: "brief.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.waitForFunction(() => document.body.innerText.includes("brief.txt"), undefined, { timeout: 15_000 });
  assert.deepEqual(stored, ["brief.txt"]);
  await page.click("button[type=submit]");
  await thanked();

  await page.goto(`${origin}/p/forms/book/meet`);
  await page.locator("#vf-times button").first().click({ timeout: 15_000 });
  await page.fill("input[data-field=name]", "Ada");
  await page.click("button[type=submit]");
  await thanked();

  assert.deepEqual(sent, ["forms.submit", "forms.submit", "bookings.availability", "bookings.book"]);
});
