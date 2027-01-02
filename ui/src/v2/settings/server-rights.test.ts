// Rights and data: logs, diagnostics and the support bundle follow the server roles, a restart takes a confirming press, and log words are drawn as text.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partServerHealth } from "./server-health.ts";
import { partServerLogs } from "./server-logs.ts";

const DEVELOPER = { roles: ["Developer"] };
const TRACE = "a".repeat(32);
const health = (me: unknown, name = "gateway") => ({
  "settings.whoami": me,
  "settings.health": { overall: "degraded", checks: [{ key: "k", title: name, state: "down", detail: name, next: name }] },
  "settings.services": { services: [{ name, state: "healthy", uptimeSeconds: 90, restarts: 0 }] },
});
/** A page that keeps what a download handed to the browser. */
function browser() {
  const saved: { name: string; blob: Blob }[] = [];
  let blob = new Blob();
  const g = globalThis as unknown as { document?: unknown };
  const before = { doc: g.document, make: URL.createObjectURL, drop: URL.revokeObjectURL };
  g.document = { createElement: () => { const a = { href: "", download: "", click() { saved.push({ name: a.download, blob }); } }; return a; } };
  URL.createObjectURL = (b) => { blob = b as Blob; return "blob:1"; };
  URL.revokeObjectURL = () => {};
  return { saved, done: () => { g.document = before.doc; URL.createObjectURL = before.make; URL.revokeObjectURL = before.drop; } };
}
const FILE = {
  "settings.export-file": { file: { name: "made.json", size: 3 } },
  "settings.export-bytes": { base64: "YWJj", size: 3 },
};

test("a member sees no logs or diagnostics, and a developer sees them without the services", async () => {
  assert.equal((await block(partServerLogs, { "settings.whoami": MEMBER })).html(), "");
  assert.equal((await block(partServerHealth, health(MEMBER))).html(), "");
  assert.ok((await block(partServerLogs, { "settings.whoami": DEVELOPER })).html().includes("slog-search"));
  const dev = await block(partServerHealth, health(DEVELOPER));
  assert.ok(dev.html().includes("diag-bundle"));
  assert.ok(!dev.html().includes("diag-restart"));
});

test("a service restarts only on the second press, and the support bundle is saved", async () => {
  const page = browser();
  try {
    const b = await block(partServerHealth, { ...health(OWNER), ...FILE, "settings.support-bundle": { fileId: "fil_1" } });
    await b.press("restart", "gateway");
    assert.equal(b.sent("settings.service-restart").length, 0);
    await b.press("yes");
    assert.deepEqual(b.sent("settings.service-restart"), [{ service: "gateway" }]);
    await b.press("run");
    assert.equal(b.sent("settings.health-run").length, 1);
    await b.press("bundle");
    assert.deepEqual(b.sent("settings.support-bundle"), [{ idempotencyKey: "n1" }]);
    assert.equal(page.saved[0]?.name, "made.json");
    assert.equal(await page.saved[0]?.blob.text(), "abc");
  } finally { page.done(); }
});

test("logs are read only when asked, with the filter typed, and a bad error id sends nothing", async () => {
  const page = browser();
  try {
    const b = await block(partServerLogs, {
      "settings.whoami": OWNER, ...FILE,
      "settings.log-search": { rows: [{ id: 1, at: 2, level: "error", msg: "m", traceId: TRACE }], total: 60, next: "c2" },
      "settings.log-export": { fileId: "fil_2" },
    });
    assert.equal(b.all.length, 0);
    b.type("id", "nope");
    await b.press("search");
    assert.equal(b.all.length, 0);
    b.type("id", "");
    b.type("cap", "files.read");
    await b.press("level", "warn");
    await b.press("search");
    await b.press("older", "c2");
    assert.deepEqual(b.sent("settings.log-search"), [{ level: "warn", cap: "files.read" }, { level: "warn", cap: "files.read", cursor: "c2" }]);
    await b.press("trace", TRACE);
    assert.deepEqual(b.sent("settings.log-trace"), [{ traceId: TRACE }]);
    await b.press("save");
    assert.deepEqual(b.sent("settings.log-export"), [{ level: "warn", cap: "files.read" }]);
    assert.equal(page.saved.length, 1);
  } finally { page.done(); }
});

test("hostile words in logs, checks, services and refusals are escaped", async () => {
  const logs = await block(partServerLogs, {
    "settings.whoami": OWNER,
    "settings.log-search": { rows: [{ id: 1, at: 2, level: HOSTILE, cap: HOSTILE, msg: HOSTILE, traceId: HOSTILE }], total: 1, next: HOSTILE },
    "settings.log-export": Object.assign(new Error("no"), { code: "validation.invalid", sentence: HOSTILE }),
  });
  await logs.press("search");
  await logs.press("save");
  const checks = await block(partServerHealth, health(OWNER, HOSTILE));
  await checks.press("restart", HOSTILE);
  const listed = await block(partServerHealth, health(OWNER, HOSTILE));
  for (const html of [logs.html(), checks.html(), listed.html()]) {
    assert.ok(html.includes("&lt;b onmouseover"));
    assert.ok(!html.includes("<b onmouseover"));
  }
});

test("with no checks the health line says only the state, not that 0 of 0 pass", async () => {
  const b = await block(partServerHealth, { ...health(OWNER), "settings.health": { overall: "healthy", checks: [] } });
  assert.match(b.html(), /Working\./);
  assert.doesNotMatch(b.html(), /checks pass/);
});
