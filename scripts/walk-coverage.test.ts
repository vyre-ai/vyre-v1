// Every browser walk runs somewhere (f-wire, 12 Nov). A walk drives Chromium against the production export and skips when VYRE_APP_DIST is not set, which is everywhere except the jobs that
// export the app first (shots.yml release-evidence and release-evidence-walks). scripts/hidden-skips.test.ts covers gates written as NAME === "1"; this covers the walks, which gate on the export
// being there. On 12 Nov 18 walk files were named in no workflow, so they had not run anywhere since they were written; three of them had gone red unseen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain JavaScript
import { dependents, imports } from "./lib/graph.mjs";
// @ts-expect-error plain JavaScript
import { withPatternSlow } from "./lib/slow-list.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflows = fs
  .readdirSync(path.join(root, ".github/workflows"))
  .filter((f) => f.endsWith(".yml"))
  .map((f) => fs.readFileSync(path.join(root, ".github/workflows", f), "utf8"))
  .join("\n");

/**
 * Walks no per-push job can run, each with where it runs instead. Take a file off when it is named in a workflow; the test fails while a listed file is already named, or is gone.
 */
export const PENDING: Readonly<Record<string, string>> = {
  "test/open-beside.walk.live.test.ts":
    "an agent opening a file beside the chat, at computer and phone width: needs the exported app, a real daemon and Chromium; run by hand before ready",
  "test/file-ask.walk.live.test.ts":
    "asking for a change to an open file, at computer and phone width: needs the exported app, a real daemon and Chromium; run by hand before ready",
  "apps/app/tests/page-requests.live.test.ts":
    "counts the requests Home, a chat and a project make when opened and checks they stay under the slow-connection limits: needs the exported app, a real daemon and Chromium; run by hand before ready",
  "apps/app/tests/chats-sidebar-shots.live.test.ts":
    "pictures and the no-dead-buttons click-through of the Chats sidebar: needs the exported app and a Chrome, run by hand on a box before ready (lane b-side); the lead may name it in a job",
  "apps/app/tests/chats-sidebar-reach.live.test.ts":
    "the walk that an archived chat and a chat past the first page are found and opened from the Chats sidebar, in a Team and a Personal Space: needs the exported app and a Chrome, run by hand on a box before ready (lane b-side); the lead may name it in a job",
  "test/relay-live-link.live.test.ts":
    "the ten-minute walk of a Space's live link through the relay shell and a local relay Worker: needs the exported app, a Chromium and tools/wrangler installed (npm ci --prefix tools/wrangler) and runs ten minutes; run by hand on a box before a relay deploy (RELAY_WALK_S=600); the lead may name it in a job with that install step",
  "test/far-enter.perf.test.ts":
    "times Enter on Home with 250 ms added to every trip to the server and counts the questions asked: needs the exported app and a Chromium; run by hand (go.sh node scripts/test-run.mjs --slow --files test/far-enter.perf.test.ts) when chat or Home changes",
  "test/next-step.walk.live.test.ts":
    "presses the next step on a refused action, a cut off answer and a failed save, at computer and phone width: needs the exported app, a real daemon and Chromium; run by hand before ready",
  "test/cut-proof.heavy.test.ts":
    "needs a running server from compose.server.yml, its claim link and VYRE_HEAVY_DOCKER; run by hand at the cut",
};

const SCAN = /^(?:apps\/app\/tests|test|testkit|host\/tests|scripts\/shots|scripts\/click)\//;
const HAS_TEST = /^\s*(?:test|it)(?:\.\w+)?\(/m;
const browser = (s: string): boolean => /playwright-core/.test(s) && /VYRE_APP_DIST/.test(s);

/**
 * Test files that open a browser on the export: they do it themselves, or anything they import does, however many files away. Looking one import deep, and only at helpers named like tests, missed
 * 24 walks (23 Dec 2026): they reach the browser through test/support. A file with no test of its own is a kit, not a walk.
 */
export function walksIn(files: string[], read: (f: string) => string): string[] {
  const rev = dependents(imports(new Set(files), read)) as Map<string, Set<string>>;
  const reach = new Set(files.filter((f) => browser(read(f))));
  for (const f of reach) for (const d of rev.get(f) ?? []) reach.add(d); // a Set grows while it is walked
  return [...reach].filter((f) => /\.test\.(ts|tsx|mjs)$/.test(f) && HAS_TEST.test(read(f))).sort();
}

function walks(): string[] {
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .filter((f) => SCAN.test(f) && /\.(ts|tsx|mjs)$/.test(f) && fs.existsSync(path.join(root, f)));
  const src = new Map(files.map((f) => [f, fs.readFileSync(path.join(root, f), "utf8")]));
  return walksIn(files, (f) => src.get(f) ?? "");
}

test("a walk is found when its browser is two imports away; a kit and a plain test are not walks", () => {
  const src: Record<string, string> = {
    "test/support/browser.ts": 'import { chromium } from "playwright-core"; process.env["VYRE_APP_DIST"];',
    "test/support/desk.ts": 'export { open } from "./browser.ts";',
    "test/desk.walk.live.test.ts": 'import { open } from "./support/desk.ts";\ntest("walks", () => {});',
    "test/desk-kit.test.ts": 'import { open } from "./support/desk.ts";',
    "test/plain.test.ts": 'test("adds", () => {});',
  };
  assert.deepEqual(
    walksIn(Object.keys(src), (f) => src[f] ?? ""),
    ["test/desk.walk.live.test.ts"],
  );
});

test("every browser walk is named in a workflow job, or listed as pending with its reason", () => {
  const all = walks();
  assert.ok(all.length > 60, `found the walks (${all.length})`);
  const unnamed = all.filter((f) => !workflows.includes(f) && !(f in PENDING));
  assert.deepEqual(unnamed, [], "a walk no job runs has never run: name it in shots.yml release-evidence-walks");
  for (const f of Object.keys(PENDING)) {
    assert.ok(fs.existsSync(path.join(root, f)), `${f} is gone: take it off PENDING`);
    assert.ok(!workflows.includes(f), `${f} is named in a workflow now: take it off PENDING`);
  }
});

// A run with --slow leaves a fast test out as NOT RUN, and with --no-skip that ends the step red after every walk in it passed (24 Dec 2026).
test("a workflow run with --slow names only slow tests", () => {
  const listed = JSON.parse(fs.readFileSync(path.join(root, "test/slow.json"), "utf8")) as { file: string }[];
  const named = workflows
    .split("\n")
    .filter((line) => /test-run\.(ts|mjs)\b.* --slow\b/.test(line))
    .flatMap((line) => line.match(/[\w./-]+\.test\.(?:ts|tsx|mjs)\b/g) ?? []);
  assert.ok(named.length > 60, `found the listed tests (${named.length})`);
  const read = (f: string): string => fs.readFileSync(path.join(root, f), "utf8");
  const slow = new Set((withPatternSlow(named, listed, read) as { file: string }[]).map((e) => e.file));
  assert.deepEqual(
    named.filter((f) => !slow.has(f)),
    [],
    "a fast test in a --slow list is not run: take it out, it runs with the fast ones",
  );
});
