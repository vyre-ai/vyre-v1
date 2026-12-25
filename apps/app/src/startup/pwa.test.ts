import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PUBLIC = path.join(APP, "public");
const HTML = fs.readFileSync(path.join(APP, "app", "+html.tsx"), "utf8");

// These pages open in time, so the wait for a page that never opens (load-again.ts) does not run out in them.
const NEVER_OPENED_MS = 20_000;

test("PWA manifest declares an installable standalone Vyre app", () => {
  const manifestPath = path.join(PUBLIC, "manifest.json");
  assert.ok(fs.existsSync(manifestPath), "apps/app/public/manifest.json must ship with the web export");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  assert.equal(manifest.name, "Vyre");
  assert.equal(manifest.short_name, "Vyre");
  // the installed app opens the plain address, which opens the new screens
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#ffffff");
  assert.equal(manifest.background_color, "#ffffff");
  const icons = manifest.icons as { src: string; sizes: string; type: string; purpose?: string }[];
  assert.ok(Array.isArray(icons));
  for (const size of ["192x192", "512x512"]) {
    const icon = icons.find((entry) => entry.sizes === size);
    assert.ok(icon, `manifest needs a ${size} icon`);
    assert.equal(icon?.type, "image/png");
    assert.match(icon?.src ?? "", /^\/icons\//);
    assert.ok(fs.existsSync(path.join(PUBLIC, (icon?.src ?? "").replace(/^\//, ""))), `${size} icon file exists`);
  }
  assert.ok(
    icons.some((entry) => entry.purpose === "maskable"),
    "Android masking has its own icon (install.test.ts checks the sizes)",
  );
});

test("web document advertises the install surface and iPhone safe-area contract", () => {
  assert.match(HTML, /rel="manifest"/);
  assert.match(HTML, /href="\/manifest\.json"/);
  assert.match(HTML, /name="theme-color"/);
  assert.match(HTML, /name="apple-mobile-web-app-capable"\s+content="yes"/);
  assert.match(HTML, /name="apple-mobile-web-app-status-bar-style"\s+content="black-translucent"/);
  assert.match(HTML, /name="apple-mobile-web-app-title"\s+content="Vyre"/);
  assert.match(HTML, /rel="apple-touch-icon"/);
  assert.match(HTML, /viewport-fit=cover/);
  assert.match(HTML, /safe-area-inset-(top|bottom)/);
});

test("service worker keeps the connection truthful while supporting offline shell and updates", () => {
  const sw = fs.readFileSync(path.join(PUBLIC, "sw.js"), "utf8");
  assert.match(sw, /const CACHE = "vyre-shell-v2"/);
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(sw, /url\.pathname\.startsWith\("\/sync"\)/);
  assert.match(sw, /req\.mode === "navigate"/);
  assert.match(sw, /await fetch\(req\)/);
  assert.match(sw, /await cache\.match\("\/"\)/);
  assert.match(sw, /await self\.skipWaiting\(\)/);
});

test("the worker keeps the page for later without fetching its files a second time", async () => {
  const asked: Record<string, string | undefined> = {};
  let done: Promise<unknown> = Promise.resolve();
  const on: Record<string, (e: unknown) => void> = {};
  const answer = (body: string) => ({ ok: true, status: 200, clone: () => answer(body), text: async () => body });
  const env = {
    self: { addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f), skipWaiting: async () => undefined },
    caches: { open: async () => ({ put: async () => undefined }) },
    fetch: async (u: string, o?: { cache?: string }) => {
      asked[u] = o?.cache;
      return answer('<link href="/_expo/static/css/app-1.css"><script src="/_expo/static/js/web/index-1.js">');
    },
  };
  new Function(...Object.keys(env), fs.readFileSync(path.join(PUBLIC, "sw.js"), "utf8"))(...Object.values(env));
  on["install"]!({ waitUntil: (p: Promise<unknown>) => void (done = p) });
  await done;
  // these never change under their name, and the page has just brought them
  assert.equal(asked["/_expo/static/js/web/index-1.js"], "default");
  assert.equal(asked["/_expo/static/css/app-1.css"], "default");
  assert.equal(asked["/"], "reload", "the page itself is asked for afresh");
  assert.equal(asked["/chat"], "reload");
});

test("production export keeps the install contract in the files a browser receives", (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    t.skip("VYRE_APP_DIST is set by the shots workflow after the production export");
    return;
  }
  const root = path.resolve(dist);
  const read = (name: string): string => fs.readFileSync(path.join(root, name), "utf8");
  const manifest = JSON.parse(read("manifest.json")) as {
    display?: string;
    start_url?: string;
    scope?: string;
    icons?: { src: string }[];
  };
  assert.equal(manifest.display, "standalone");
  // the installed app opens the plain address, which opens the new screens
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.ok(manifest.icons?.length);
  for (const icon of manifest.icons ?? [])
    assert.ok(fs.statSync(path.join(root, icon.src.replace(/^\//, ""))).size > 0, icon.src);
  const html = read("index.html");
  assert.match(html, /rel="manifest"[^>]+href="\/manifest\.json"/);
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(read("sw.js"), /vyre-shell-v2/);
});

test("the web session persistence contract remains local and explicit", () => {
  const stored = fs.readFileSync(path.join(APP, "src", "shell", "session", "stored.ts"), "utf8");
  assert.match(stored, /const KEY = "vyre\.session\.v1"/);
  assert.match(stored, /localStorage/);
  const sw = fs.readFileSync(path.join(PUBLIC, "sw.js"), "utf8");
  assert.match(sw, /startsWith\("\/api\/"\)/);
  assert.match(sw, /startsWith\("\/sync"\)/);
});

test("the service worker registers once the app is usable after load, not at load while startup still runs", async () => {
  const { bootScript } = await import("./boot.ts");
  const run = (order: ("load" | "usable")[], waitMs: number): Promise<number> => {
    const on = new Map<string, () => void>();
    let registered = 0;
    const timers: { at: number; fn: () => void }[] = [];
    let now = 0;
    const win = {
      performance: { mark() {}, now: () => 0 },
      location: { search: "" },
      URLSearchParams,
      document: { documentElement: { style: { setProperty() {} }, setAttribute() {} } },
      navigator: {
        serviceWorker: {
          register: () => {
            registered++;
            return { catch() {} };
          },
        },
      },
      addEventListener: (type: string, fn: () => void) => on.set(type, fn),
      setTimeout: (fn: () => void, ms: number) => timers.push({ at: now + ms, fn }),
    };
    new Function(...Object.keys(win), "window", bootScript())(...Object.values(win), win);
    for (const e of order) on.get(e === "load" ? "load" : "vyre:usable")?.();
    now = waitMs;
    for (const t of timers.splice(0)) if (t.at <= now) t.fn();
    return Promise.resolve(registered);
  };
  assert.equal(await run(["load"], 100), 0, "load alone does not register while the app is still starting");
  assert.equal(await run(["load", "usable"], 0), 1);
  assert.equal(await run(["usable", "load"], 0), 1);
  assert.equal(await run(["load"], 5000), 1, "a page that never marks usable still gets its worker");
  assert.equal(await run(["load", "usable", "usable"], 5000), 1, "registered once");
});

test("the desktop app never registers the service worker: the window has the shell, or the page is the app's own origin", async () => {
  const { bootScript } = await import("./boot.ts");
  const run = (extra: Record<string, unknown>, loc: Record<string, string>): number => {
    const on = new Map<string, () => void>();
    let registered = 0;
    const timers: Array<() => void> = [];
    const win: Record<string, unknown> = {
      performance: { mark() {}, now: () => 0 },
      location: { search: "", ...loc },
      URLSearchParams,
      document: { documentElement: { style: { setProperty() {} }, setAttribute() {} } },
      navigator: {
        serviceWorker: {
          register: () => {
            registered++;
            return { catch() {} };
          },
        },
      },
      addEventListener: (type: string, fn: () => void) => on.set(type, fn),
      setTimeout: (fn: () => void, ms = 0) => void (ms < NEVER_OPENED_MS && timers.push(fn)),
    };
    const window = { ...win, ...extra };
    new Function(...Object.keys(win), "window", bootScript())(...Object.values(win), window);
    on.get("load")?.();
    on.get("vyre:usable")?.();
    for (const t of timers.splice(0)) t();
    return registered;
  };
  assert.equal(run({}, { protocol: "https:", hostname: "team.example.com" }), 1, "a browser registers it");
  assert.equal(run({ __TAURI__: {} }, { protocol: "http:", hostname: "tauri.localhost" }), 0, "Windows app");
  assert.equal(run({ __TAURI_INTERNALS__: {} }, { protocol: "tauri:", hostname: "localhost" }), 0, "Mac app");
  assert.equal(
    run({}, { protocol: "http:", hostname: "tauri.localhost" }),
    0,
    "the app's own origin even before the shell's globals",
  );
});

test("on a phone address the relay shell's worker carries the page, and the app does not register its own over it", async () => {
  const { bootScript } = await import("./boot.ts");
  const run = (controller: { scriptURL: string } | null): number => {
    const on = new Map<string, () => void>();
    let registered = 0;
    const win = {
      performance: { mark() {}, now: () => 0 },
      location: { search: "" },
      URLSearchParams,
      URL,
      document: { documentElement: { style: { setProperty() {} }, setAttribute() {} } },
      navigator: {
        serviceWorker: {
          controller,
          register: () => {
            registered++;
            return { catch() {} };
          },
        },
      },
      addEventListener: (type: string, fn: () => void) => on.set(type, fn),
      setTimeout: (fn: () => void, ms = 0) => void (ms < NEVER_OPENED_MS && fn()),
    };
    new Function(...Object.keys(win), "window", bootScript())(...Object.values(win), win);
    on.get("load")?.();
    on.get("vyre:usable")?.();
    return registered;
  };
  assert.equal(run({ scriptURL: "https://acme.vyre.run/__vyre/sw.js" }), 0, "the phone shell's worker stays in charge");
  assert.equal(run({ scriptURL: "https://space.example/sw.js" }), 1, "the app's own worker updates as before");
  assert.equal(run(null), 1);
});

test("a page held by the relay's worker on an origin that answers as a Space retires it and reloads once", async () => {
  const { bootScript } = await import("./boot.ts");
  const run = async (info: { ok: boolean; json: boolean }, already = false) => {
    const on = new Map<string, () => void>();
    const log = { unregistered: 0, reloads: 0, registered: 0 };
    const store = new Map<string, string>(already ? [["vyre:retired", "1"]] : []);
    const win = {
      performance: { mark() {}, now: () => 0 },
      location: { search: "", reload: () => void log.reloads++ },
      URLSearchParams,
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
      document: { documentElement: { style: { setProperty() {} }, setAttribute() {} } },
      fetch: async () => ({
        ok: info.ok,
        headers: { get: () => (info.json ? "application/json" : "text/html") },
      }),
      navigator: {
        serviceWorker: {
          controller: { scriptURL: "https://alex.vyre.run/__vyre/sw.js" },
          getRegistrations: async () => [
            {
              active: { scriptURL: "https://alex.vyre.run/__vyre/sw.js" },
              unregister: async () => void log.unregistered++,
            },
          ],
          register: () => (log.registered++, { catch() {} }),
        },
      },
      addEventListener: (type: string, fn: () => void) => on.set(type, fn),
      setTimeout: (fn: () => void, ms = 0) => void (ms < NEVER_OPENED_MS && fn()),
    };
    new Function(...Object.keys(win), "window", bootScript())(...Object.values(win), win);
    on.get("vyre:usable")?.();
    on.get("load")?.();
    await new Promise((r) => setTimeout(r, 20));
    return log;
  };
  assert.deepEqual(
    await run({ ok: false, json: false }),
    { unregistered: 1, reloads: 1, registered: 0 },
    "direct: retired, once",
  );
  assert.deepEqual(
    await run({ ok: false, json: false }, true),
    { unregistered: 1, reloads: 0, registered: 0 },
    "no reload loop",
  );
  assert.deepEqual(
    await run({ ok: true, json: true }),
    { unregistered: 0, reloads: 0, registered: 0 },
    "still the relay: left alone",
  );
});
