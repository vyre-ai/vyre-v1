// How many calls a reload of 2.0 makes, and which ones Home waits for. The app's own shell and session run in Chromium against a server that answers by capability and writes down every call.
// Skips with a message when the box has no Chromium.
// @reads /apps/app/src/shell/session/ShellHost.tsx
// @reads /apps/app/src/shell/session/session.ts
// @reads /ui/src/v2/shell/actions.ts
// @reads /ui/src/v2/shell/index.ts
// @reads /ui/src/v2/shell/live.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { routes } from "../../../../../generated/routes.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const need = createRequire(path.join(REPO, "package.json"));
const at = (rel: string): string => JSON.stringify(path.join(REPO, rel));

const STORED = {
  baseUrl: "https://space.test",
  token: "made-up",
  personId: "per_1",
  marker: "m",
  def: { spaceId: "spc_1", name: "Harbor Dental", kind: "team", address: "space.test", role: "Owner", tint: ["#6E5CF0", "#9B6BE8"], kit: "northwind", skinDefault: "system", starred: true, needsYou: false, console: true, terminal: true, counts: {}, dots: {} },
};
const ENTRY = `import { createRoot } from "react-dom/client";
import { ShellHost } from ${at("apps/app/src/shell/session/ShellHost.tsx")};
import { openRealSession } from ${at("apps/app/src/shell/session/session.ts")};
import { registerShellPlaces } from ${at("apps/app/src/shell/places.ts")};
registerShellPlaces();
createRoot(document.getElementById("root")).render(<ShellHost stored={${JSON.stringify(STORED)}} open={openRealSession} onSignedOut={() => { document.title = "signed out"; }} onHub={() => {}} />);`;

const goal = (n: number) => ({ id: `gol_${n}`, projectId: `prj_${n}`, title: `Goal ${n}`, status: "active", progress: { tasks: 3, tasksDone: 1 }, spentMicros: 0 });
const GOALS = Array.from({ length: 8 }, (_, i) => goal(i + 1));
const ANSWERS: Record<string, unknown> = {
  "identity.whoami": { principal: { kind: "person", id: "per_1" }, name: "Dana Reyes", roles: ["Owner"], deviceId: "dev_1", email: "dana@harbor.test" },
  "spaces.get": { space: { id: "spc_1", name: "Harbor Dental", kind: "team", fingerprint: "m", defaults: {} } },
  "spaces.switcher": { name: "Harbor Dental", role: "Owner", kind: "team", unread: 2, needsYou: 1 },
  // a person with a time zone: asked once on this device, so a reload does not ask for it
  "settings.get": { row: { key: "profile.timezone", value: "America/New_York", source: "person" } },
  "settings.kit.get": { kit: { effective: "northwind" } },
  "goals.list": { goals: GOALS },
  "projects.list": { projects: [] },
  "agents.list": { agents: [{ agentId: "agt_1", name: "Assistant", kind: "assistant", status: "idle" }] },
  "agents.erased": { agents: [] },
  "access.principals.list": { principals: [] },
  "access.groups.list": { groups: [] },
  "connections.list": { connections: [] },
  "tasks.needs_you": { items: [{ task: { id: "tsk_1", title: "Send version 3?", goalId: "gol_1", kind: "approve" }, yourTurn: true }], total: 1 },
  "tasks.count_needs_you": { count: 1 },
  "runs.count": { count: 0 },
  "home.checklist": { visible: false, items: [] },
  // only the old screens ask for these: answered, so a page that asks for them again is counted and not broken
  "chat.recent": { starred: [], today: [], yesterday: [], earlier: [] },
  "chats.sidebar": { rail: 0 },
  "channels.list": { channels: [] },
  "notifications.list": { notifications: [] },
  "notifications.mute.list": { mutes: [] },
  "search.recent.list": { hits: [] },
  "mail.mailbox.list": { mailboxes: [] },
  "calendar.list_calendars": { calendars: [] },
  "telephony.number.list": { numbers: [] },
  "engine.spend.by_project": { totalMicros: 5_000_000 },
  "engine.spend.by_space": { totalMicros: 5_000_000, byProject: [{ projectId: "prj_1", name: "Goal 1", micros: 5_000_000 }], noProjectMicros: 0, unknownCount: [], whole: true },
};

// no browser on this machine: null, and the tests below are skipped
const browser: import("playwright-core").Browser | null = await Promise.resolve()
  .then(() => (need("playwright-core") as typeof import("playwright-core")).chromium.launch({ args: ["--no-sandbox"] }))
  .catch(() => null);
after(() => browser?.close());

let bundled: Promise<string> | null = null;
const bundle = (): Promise<string> =>
  (bundled ??= (need("esbuild") as typeof import("esbuild"))
    .build({
      stdin: { contents: ENTRY, loader: "tsx", resolveDir: REPO },
      bundle: true,
      write: false,
      outdir: "/out",
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      logLevel: "silent",
      alias: { "react-native": path.join(REPO, "node_modules/react-native-web") },
      loader: { ".png": "empty", ".svg": "empty", ".woff2": "empty", ".ttf": "empty", ".wasm": "empty" },
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}", global: "window", __DEV__: "false", "import.meta.url": '"https://space.test/app.js"' },
      // the app's own build leaves these empty in a browser as well
      plugins: [{ name: "no-node", setup: (b) => { b.onResolve({ filter: /^node:/ }, (a) => ({ path: a.path, namespace: "empty" })); b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "module.exports = {};" })); } }],
      tsconfig: path.join(REPO, "tsconfig.base.json"),
    })
    .then((r) => r.outputFiles.find((f) => f.path.endsWith(".js"))!.text));

const capAt = new Map(routes.map((r) => [`${r.method} ${r.path}`, r.cap]));

/** A project's card on Home. */
const CARDS = ".x7-wg.p";
const LINK_DOWN_MS = 5000;

type Reload = (silent: readonly string[], restMs: number) => Promise<string[]>;
/** Opens the page once. `reload` then loads it again as a person would and gives back every call of that time; a capability in `silent` gets no answer. */
async function visit(then: (reload: Reload) => Promise<void>): Promise<void> {
  const context = await browser!.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  let seen: string[] = [];
  let quiet: readonly string[] = [];
  const js = await bundle();
  // there is no live link here, and its stand-in reads everything again every few seconds: that is not the reload
  await page.addInitScript((ms) => {
    const real = window.setInterval;
    window.setInterval = ((f: () => void, every: number) => (every === ms ? 0 : real(f, every))) as typeof window.setInterval;
  }, LINK_DOWN_MS);
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === "/v2") return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><body><div id="root" style="position:fixed;inset:0;display:flex"></div><script src="/app.js"></script>' });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
    const cap = capAt.get(`${req.method()} ${url.pathname}`);
    if (!cap) return route.fulfill({ status: 404, body: "{}" });
    // the archived projects are another question than the active ones, under the same name
    const gone = cap === "projects.list" && /archived/.test(`${url.search}${req.postData() ?? ""}`);
    seen.push(gone ? `${cap}:archived` : cap);
    if (quiet.includes(cap)) return undefined;
    await new Promise((r) => setTimeout(r, 300)); // a server is never there at once, and a call still on its way is what the next one shares
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: ANSWERS[cap] ?? {} }) });
  });
  try {
    await page.goto("https://space.test/v2");
    await page.waitForSelector(CARDS);
    await page.waitForTimeout(1500); // what the device keeps for the next visit is written a moment later
    await then(async (silent, restMs) => {
      seen = [];
      quiet = silent;
      await page.reload();
      await page.waitForSelector(CARDS);
      await page.waitForTimeout(restMs);
      return seen;
    });
  } finally {
    await context.close();
  }
}

const BESIDE = ["identity.whoami", "spaces.get", "spaces.switcher", "spaces.mine", "settings.kit.get", "devices.touch", "connections.list", "access.principals.list", "access.groups.list", "runs.count", "dashboard.get", "notifications.away.get", "mcp.oauth.waiting", "engine.spend.by_space", "agents.look.get", "notifications.list"];

test("a reload asks for each thing once, and Home waits only for what it shows", { skip: browser ? false : "no Chromium on this machine" }, () =>
  visit(async (reload) => {
    // the old screens' own first lists were asked for from a second and a half after the page opened
    const seen = await reload([], 2500);
    const said = `${seen.length} calls: ${[...seen].sort().join(" ")}`;
    assert.deepEqual([...new Set(seen.filter((c, i) => seen.indexOf(c) !== i))], [], `asked twice, ${said}`);
    assert.ok(seen.length <= 26, said); // 26: Home shows the last talks above the box, the ideas card, the question above the box, the Archived line and the reminders that went off (notifications.list); one call each
    assert.ok(!seen.includes("tasks.list"), "something waits, so what was set aside is not asked for");
    assert.equal(seen.filter((c) => c.startsWith("engine.spend")).length, 1, "the money of all projects is one call");
    // the projects are drawn while everything Home does not show there is still unanswered
    const drawn = await reload(BESIDE, 0);
    assert.ok(drawn.includes("goals.list"), "Home asked the server, it did not only show what was kept");
  }));
