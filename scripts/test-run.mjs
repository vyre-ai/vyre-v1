#!/usr/bin/env node
// Runs one `node --test` process per test file, in parallel, each under a hard cap (30 s, or capSec from test/slow.json, max 120, or 300 s for LONG in lib/slow-list.mjs).
// Files listed in test/slow.json run only with --slow. A pass is cached on the runner by import-closure hash; failures never are.
//   node scripts/test-run.mjs --all | --affected [base] | --files a b c [--rest-ok]   [--shard i/n] [--slow] [--no-cache] [--no-skip] [--jobs N]
// A file that skipped a test is never "ok": it reads skip (nothing ran) or part (some did not run), and --no-skip makes either a failure.
import fs from "node:fs";
import os from "node:os";
import { leftOut } from "./lib/left-out.mjs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { takeSlot } from "./lib/box-slots.mjs";
import { TEST, importsAndNamed, cacheKey, noCache, startsServer, reachesServer, opensScreen } from "./lib/graph.mjs";
import { splitPerf } from "./lib/perf-skip.mjs";
import { blocking } from "./lib/gate.mjs";
import { endGroupsOnExit, killGroup, spawnGroup } from "./lib/proc-group.mjs";
import { greenLine, neverRan, notRunList, skipFailure, skippedOf } from "./lib/skips.mjs";
import { capTimesFor, withPatternSlow } from "./lib/slow-list.mjs";
import { testEnv } from "./lib/test-env.mjs";
import { ownTmp } from "./lib/own-tmp.mjs";
import { ensureDeps } from "./shots/ensure-deps.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUNNER_VERSION = "4"; // 4: a pass kept before 28 Dec 2026 may be another test's
const MAX_SLOW = 76; // keep equal to MAX_ENTRIES in slow-check.ts (scripts/slow-check.test.ts fails when they differ)
const arg = (n) => process.argv.includes(n);
const val = (n) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const read = (f) => fs.readFileSync(path.join(REPO, f), "utf8");
const tracked = new Set(
  spawnSync("git", ["ls-files"], { cwd: REPO, encoding: "utf8" }).stdout.split("\n").filter(Boolean),
);
const slow = JSON.parse(read("test/slow.json"));
const counted = slow.filter((s) => s.perf !== true).length;
if (counted > MAX_SLOW) {
  console.error(`test/slow.json has ${counted} entries, cap is ${MAX_SLOW}`);
  process.exit(1);
}
// a join shares its machine with other work, so a file that is fine alone can pass its limit there. It gives more time, and only it does
const capTimes = Math.min(4, Math.max(1, Number(process.env.VYRE_TEST_CAP_TIMES) || 1));
const slowBy = new Map(slow.map((s) => [s.file, s]));
for (const s of slow)
  if (!(s.capSec <= 120) || !s.owner || !s.reason) {
    console.error(`slow entry ${s.file} needs capSec<=120, owner, reason`);
    process.exit(1);
  }

let files;
if (arg("--files")) files = process.argv.slice(process.argv.indexOf("--files") + 1).filter((a) => !a.startsWith("--"));
else if (arg("--affected")) {
  const sel = spawnSync("node", [path.join(REPO, "scripts/ci-select.mjs"), val("--affected") || "origin/main"], {
    cwd: REPO,
    encoding: "utf8",
  });
  if (sel.status !== 0) {
    process.stderr.write(sel.stderr);
    process.exit(1);
  }
  const r = JSON.parse(sel.stdout);
  console.log(`select: ${r.all ? "all" : r.files.length + " files"} ${r.why.join("; ")}`);
  files = r.all ? [...tracked].filter((f) => TEST.test(f)) : r.files;
} else files = [...tracked].filter((f) => TEST.test(f));
files = files.filter((f) => TEST.test(f) && tracked.has(f)).sort();
if (arg("--gate")) files = blocking(files, read); // only what stops a release (scripts/lib/gate.mjs)
for (const e of withPatternSlow(files, slow, read)) slowBy.set(e.file, e); // slow by pattern (golden steps) as well as by list
files = files.filter((f) => (arg("--slow") ? slowBy.has(f) : !slowBy.has(f)));
// Files somebody named and this run leaves out are said, and the run fails: "0 failed" over fewer files than were asked for reads as if all of them passed (22 Dec). --rest-ok is for a list a program made.
const left = arg("--files")
  ? leftOut(process.argv.slice(process.argv.indexOf("--files") + 1), files, {
      tracked,
      slow: slowBy,
      isTest: (f) => TEST.test(f),
      slowRun: arg("--slow"),
    })
  : [];
for (const l of left) console.log(`NOT RUN ${l.file} (${l.why})`);
const leftFails = left.length > 0 && !arg("--rest-ok");

let perfOnly = false; // every file asked for is a speed test this machine leaves out, each said on its own line
// Perf files (test/slow.json "perf": true) run only where speed is measured: skipped in every other shard, one line each.
{
  const sp = splitPerf(files, slow, process.env);
  for (const f of sp.skipped) console.log(`skip (perf) ${f}`);
  files = sp.run;
  perfOnly = files.length === 0 && sp.skipped.length > 0;
}

const shard = (val("--shard") || "1/1").split("/").map(Number);
files = files.filter((_, i) => i % shard[1] === shard[0] - 1);

const cacheDir = (() => {
  for (const d of [
    process.env.VYRE_PASS_CACHE,
    "/var/lib/ci-run/pass-cache-v1",
    path.join(os.tmpdir(), "pass-cache-v1"),
  ]) {
    if (!d) continue;
    try {
      fs.mkdirSync(d, { recursive: true });
      fs.accessSync(d, fs.constants.W_OK);
      return d;
    } catch {
      /* next */
    }
  }
  return null;
})();
const useCache = !arg("--no-cache") && cacheDir;
const fwd = importsAndNamed(tracked, read);
const env = { node: process.version, runner: RUNNER_VERSION, tag: process.env.VYRE_ENV_TAG || "ci" };
// Ruling 21: .tsx tests (and .ts tests that opt in with `// @tsx`) run through the tsx loader, with react-native mapped to react-native-web.
const needsTsx = (f) => f.endsWith(".tsx") || /^\s*\/\/\s*@tsx\b/m.test(read(f));
const tsxArgs = ["--import", "tsx", "--import", path.join(REPO, "scripts/shots/rn-alias.mjs")];
if (files.some(needsTsx)) await ensureDeps(REPO);
const nocache = (f) => startsServer(f) || slowBy.has(f) || noCache(read(f)) || reachesServer(f, fwd) || opensScreen(f, fwd, read); // @nocache, a test that lists a directory, or one that builds a screen (scripts/lib/graph.mjs)

const run = async (f) => {
  const key = useCache && !nocache(f) ? cacheKey(f, fwd, read, env) : null;
  const marker = key && path.join(cacheDir, key);
  if (marker && fs.existsSync(marker)) return { f, ok: true, cached: true, ms: 0 };
  const free = await takeSlot(); // on the shared box test files take turns; the time limit starts after the wait
  try {
    return await runNow(f, key, marker);
  } finally {
    free();
  }
};
const NOT_RUN = path.join(REPO, "test/not-run.txt");
const listedNotRun = notRunList(fs.existsSync(NOT_RUN) ? fs.readFileSync(NOT_RUN, "utf8") : "");
const runNow = (f, key, marker) =>
  new Promise((resolve) => {
    const cap = (slowBy.get(f)?.capSec ?? 30) * 1000 * capTimes /* ruling 52: 30 s fast cap, was 20 */,
      t0 = Date.now();
    endGroupsOnExit();
    const base = testEnv({
      ...process.env,
      ...(needsTsx(f) ? { TSX_TSCONFIG_PATH: path.join(REPO, "tsconfig.base.json") } : {}),
      VYRE_TEST_CAP_TIMES: capTimesFor(cap),
      VYRE_TEST_SLOTS: "off", // this file's turn covers what it starts: a run it starts itself must not stand in line behind it
    });
    const tmp = ownTmp(base);
    const p = spawnGroup(process.execPath, [...(needsTsx(f) ? tsxArgs : []), "--test", `--test-timeout=${cap}`, f], {
      cwd: REPO,
      env: tmp.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    // the watchdog ends the file's whole process group (scripts/lib/proc-group.mjs), and so does the file's end: nothing it started outlives it
    const dog = setTimeout(() => {
      out += `\nwatchdog: ${f} exceeded ${cap / 1000} s\n`;
      void killGroup(p);
    }, cap + 2000);
    p.on("close", async (code) => {
      clearTimeout(dog);
      if (!(await killGroup(p))) out += `\n${f}: some of its processes were still there 5 s after the file ended\n`;
      tmp.drop();
      const ms = Date.now() - t0;
      const why = code !== 0 ? null : arg("--no-skip") ? skipFailure(f, out) : neverRan(f, out, listedNotRun);
      const ok = code === 0 && why === null;
      const skipped = ok && skippedOf(out).n > 0;
      if (ok && !skipped && marker) {
        try {
          fs.writeFileSync(marker, JSON.stringify({ key, durationMs: ms, file: f }));
        } catch {
          /* cache is best effort */
        }
      }
      resolve({ f, ok, cached: false, ms, out: why ?? out, skipped });
    });
  });

const jobs = Number(val("--jobs")) || Math.max(2, Math.floor(os.cpus().length / 2));
const results = [],
  queue = [...files];
const t0 = Date.now();
await Promise.all(
  Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) results.push(await run(queue.shift()));
  }),
);
for (const r of results.sort((a, b) => a.f.localeCompare(b.f))) {
  if (r.ok) console.log(greenLine(r.f, r.out ?? "", r.cached ? "(cached)" : `${r.ms} ms`));
  else console.log(`FAIL ${r.f} ${r.ms} ms\n${r.out}`);
}
const failed = results.filter((r) => !r.ok);
const cachedN = results.filter((r) => r.cached).length;
console.log(
  `${results.length} files, ${cachedN} cached, ${failed.length} failed, ${results.filter((r) => r.skipped).length} with skipped tests, ${Date.now() - t0} ms, shard ${shard.join("/")}`,
);
// a cached pass did not run this time: say how many, on the run page too, so a green shard of replayed passes is visible
console.log(
  `pass cache: ${cachedN} of ${results.length} files in shard ${shard.join("/")} were served from a cached pass and did not run`,
);
if (process.env.GITHUB_ACTIONS === "true")
  console.log(
    `::notice title=pass cache::${cachedN} of ${results.length} files in this job were served from a cached pass and did not run`,
  );
// files were asked for and none ran: that is not a pass. Only a list a program made (--rest-ok) may come out empty
const nothing = arg("--files") && !arg("--rest-ok") && results.length === 0 && !perfOnly;
if (nothing) console.log("NOTHING RAN: files were asked for and no test ran, so this is a failure");
// on a busy machine the reader of this pipe is slow, and leaving at once drops what is still unwritten: 740 results were lost in one release check (2 Jan 2027). Leave once it is out.
const code = failed.length || leftFails || nothing ? 1 : 0;
process.stdout.write("", () => process.exit(code));
