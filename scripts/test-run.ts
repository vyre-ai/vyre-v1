// Per-file runner (ARCH 10.2): one `node --test` process per file with --test-timeout and a watchdog at the file cap.
// A file over its cap fails with the slowest-test breakdown. The cap is 30 s unless test/slow.json lists the file (capSec <= 120) or LONG in lib/slow-list.mjs does (300 s).
// Selection (ci-select) and the pass cache live in scripts/test-run.mjs; this module is the watchdog, breakdown and timings.
//   node scripts/test-run.ts --files a.test.ts b.test.ts [--slow] [--jobs N] [--timings] [--no-skip] [--rest-ok]
// --no-skip: a file that skipped any test fails, with the reasons (release evidence: a skipped test is not a pass).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { leftOut } from "./lib/left-out.mjs";
import { splitPerf } from "./lib/perf-skip.mjs";
import { endGroupsOnExit, killGroup, spawnGroup } from "./lib/proc-group.mjs";
import { allSkipped, greenLine, neverRan, notRunList, skipFailure, skippedOf } from "./lib/skips.mjs";
import { capTimesFor, withPatternSlow } from "./lib/slow-list.mjs";
import { testEnv } from "./lib/test-env.mjs";
import { ownTmp } from "./lib/own-tmp.mjs";
import type { SlowEntry } from "./slow-check.ts";

// Ruling 52 (P-CI_31): 30 s, was 20 s. Cold pass caches on the new hosts and hosted runners made real 20-22 s UI files hit the old cap; CI hygiene only, speed budgets stay on v1-perf (ruling 46).
export const DEFAULT_CAP_MS = 30_000;

export type RunResult = {
  file: string;
  ok: boolean;
  ms: number;
  capMs: number;
  overCap: boolean;
  breakdown: { name: string; ms: number }[];
  out: string;
};

/** Cap in ms for a file: its slow-list capSec, else the default. */
export function capFor(file: string, slow: SlowEntry[], defaultMs = DEFAULT_CAP_MS): number {
  const hit = slow.find((s) => s.file === file);
  return hit ? hit.capSec * 1000 : defaultMs;
}

/** Slowest tests from spec-reporter output lines like "✔ name (123.4ms)". Suites and the file line are skipped by taking leaf lines only. */
export function breakdown(out: string, top = 5): { name: string; ms: number }[] {
  const rows: { name: string; ms: number }[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*[✔✖]\s+(.*?)\s+\(([\d.]+)ms\)\s*$/u);
    if (m) rows.push({ name: m[1], ms: Math.round(Number(m[2])) });
  }
  return rows.sort((a, b) => b.ms - a.ms).slice(0, top);
}

/** Runs one test file in its own node process. Fails (overCap) if it runs past capMs, even when every test passed. */
export function runFile(file: string, opts: { cwd?: string; capMs?: number } = {}): Promise<RunResult> {
  // the environment of a test file is built in scripts/lib/test-env.mjs, shared with test-run.mjs so the two runners cannot drift
  const base: NodeJS.ProcessEnv = testEnv(process.env);
  const tmp = ownTmp(base);
  const env: NodeJS.ProcessEnv = tmp.env;
  // Ruling 21 (same rule as test-run.mjs): .tsx files, and .ts files that opt in with `// @tsx`, run through the tsx loader with react-native mapped to react-native-web.
  const cwd0 = opts.cwd ?? process.cwd();
  const tsx =
    file.endsWith(".tsx") ||
    (() => {
      try {
        return /^\s*\/\/\s*@tsx\b/m.test(fs.readFileSync(path.resolve(cwd0, file), "utf8"));
      } catch {
        return false;
      }
    })();
  if (tsx) env.TSX_TSCONFIG_PATH = path.join(cwd0, "tsconfig.base.json");
  const loader = tsx ? ["--import", "tsx", "--import", path.join(cwd0, "scripts/shots/rn-alias.mjs")] : [];
  const capMs = opts.capMs ?? DEFAULT_CAP_MS,
    cwd = opts.cwd ?? process.cwd(),
    t0 = Date.now();
  env.VYRE_TEST_CAP_TIMES = capTimesFor(capMs);
  return new Promise((resolve) => {
    endGroupsOnExit();
    const p = spawnGroup(
      process.execPath,
      [
        ...loader,
        "--test",
        "--test-reporter=spec",
        "--test-reporter-destination=stdout",
        `--test-reporter=${path.join(path.dirname(fileURLToPath(import.meta.url)), "lib/failure-reporter.mjs")}`,
        "--test-reporter-destination=stdout",
        `--test-timeout=${capMs}`,
        file,
      ],
      { cwd, stdio: ["ignore", "pipe", "pipe"], env },
    );
    let out = "",
      overCap = false;
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    // watchdog 2 s after the cap, so a file just over it is reported over-cap with its breakdown, not killed mid-test; it ends the file's whole process group (proc-group.mjs)
    let leftover = "";
    const dog = setTimeout(() => {
      overCap = true;
      void killGroup(p).then((gone) => {
        if (!gone) leftover = `\nwatchdog: ${file}: some of its processes were still there 5 s after the kill\n`;
      });
    }, capMs + 2000);
    p.on("close", async (code) => {
      clearTimeout(dog);
      // whatever the file left behind (a child of its own that outlived it) goes with it, and is waited for
      if (!(await killGroup(p)))
        leftover ||= `\n${file}: some of its processes were still there 5 s after the file ended\n`;
      out += leftover;
      tmp.drop();
      const ms = Date.now() - t0;
      overCap = overCap || ms > capMs;
      const rows = breakdown(out);
      if (overCap)
        out += `\nwatchdog: ${file} exceeded its ${capMs / 1000} s cap after ${ms} ms\nslowest tests:\n${rows.map((r) => `  ${r.ms} ms  ${r.name}`).join("\n") || "  (none finished)"}\n`;
      resolve({ file, ok: code === 0 && !overCap, ms, capMs, overCap, breakdown: rows, out });
    });
  });
}

export { allSkipped, skippedOf };

/** Merges this run's durations into a timings table: { file: { ms, at } }. */
export function mergeTimings(
  prev: Record<string, { ms: number; at: string }>,
  results: RunResult[],
  at = new Date().toISOString(),
) {
  const next = { ...prev };
  for (const r of results) if (r.ok) next[r.file] = { ms: r.ms, at };
  return next;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const repo = path.resolve(path.dirname(self), "..");
  const arg = (n: string) => process.argv.includes(n),
    val = (n: string) => {
      const i = process.argv.indexOf(n);
      return i >= 0 ? process.argv[i + 1] : undefined;
    };
  const slow: SlowEntry[] = JSON.parse(fs.readFileSync(path.join(repo, "test/slow.json"), "utf8"));
  const files = process.argv
    .slice(process.argv.indexOf("--files") + 1)
    .filter((a) => !a.startsWith("--") && a !== val("--jobs"));
  const slowAll = withPatternSlow(files, slow, (f) => fs.readFileSync(path.join(repo, f), "utf8")) as SlowEntry[]; // slow by pattern (golden steps) as well as by list
  const sp = splitPerf(
    files.filter((f) => (arg("--slow") ? slowAll.some((s) => s.file === f) : !slowAll.some((s) => s.file === f))),
    slow,
    process.env,
  );
  for (const f of sp.skipped) console.log(`skip (perf) ${f}`); // speed numbers count only on the perf host (ruling 46)
  const picked = sp.run.filter((f) => fs.existsSync(path.join(repo, f)));
  // A named file this run leaves out is said and fails the run, as in test-run.mjs. --rest-ok is for a list a program made.
  const restOk = arg("--rest-ok");
  const left = restOk
    ? []
    : leftOut(files, [...picked, ...sp.skipped], {
        tracked: new Set(files.filter((f) => fs.existsSync(path.join(repo, f)))),
        slow: new Map(slowAll.map((e) => [e.file, e])),
        isTest: (f: string) => /\.test\.[cm]?[jt]sx?$/.test(f),
        slowRun: arg("--slow"),
      });
  for (const l of left) console.log(`NOT RUN ${l.file} (${l.why})`);
  const nothing = !restOk && picked.length === 0 && sp.skipped.length === 0;
  if (nothing) console.log("NOTHING RAN: files were asked for and no test ran, so this is a failure");
  if (picked.some((f) => f.endsWith(".tsx") || /^\s*\/\/\s*@tsx\b/m.test(fs.readFileSync(path.join(repo, f), "utf8"))))
    await (await import("./shots/ensure-deps.mjs")).ensureDeps(repo);
  const jobs = Number(val("--jobs")) || Math.max(2, Math.floor(os.cpus().length / 2));
  const queue = [...picked],
    results: RunResult[] = [];
  const times = Math.min(4, Math.max(1, Number(process.env.VYRE_TEST_CAP_TIMES) || 1));
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      while (queue.length) {
        const f = queue.shift()!;
        // a retry on a busy machine asks for more time (release-tests.sh); test-run.mjs already gives it
        results.push(await runFile(f, { cwd: repo, capMs: capFor(f, slowAll) * times }));
      }
    }),
  );
  const notRunFile = path.join(repo, "test/not-run.txt");
  const listed = notRunList(fs.existsSync(notRunFile) ? fs.readFileSync(notRunFile, "utf8") : "");
  for (const r of results) {
      const why = !r.ok ? null : arg("--no-skip") ? skipFailure(r.file, r.out) : neverRan(r.file, r.out, listed);
      if (why === null) continue;
      r.ok = false;
      r.out = why;
    }
  let skipped = 0;
  for (const r of results.sort((a, b) => a.file.localeCompare(b.file))) {
    if (r.ok) {
      if (skippedOf(r.out).n > 0) skipped += 1;
      console.log(greenLine(r.file, r.out, `${r.ms} ms`));
    } else console.log(`FAIL ${r.file} ${r.ms} ms\n${r.out}`);
  }
  console.log(
    `${results.length} files, ${results.filter((r) => !r.ok).length} failed, ${skipped} with skipped tests (a skipped test did not run and is not a pass)`,
  );
  if (arg("--timings")) {
    const tf = path.join(repo, "test/timings.json");
    fs.writeFileSync(
      tf,
      JSON.stringify(mergeTimings(JSON.parse(fs.readFileSync(tf, "utf8")), results), null, 2) + "\n",
    );
  }
  // on a busy machine the reader of this pipe is slow, and leaving at once drops what is still unwritten: 740 results were lost in one release check (2 Jan 2027). Leave once it is out.
  const code = results.some((r) => !r.ok) || left.length > 0 || nothing ? 1 : 0;
  process.stdout.write("", () => process.exit(code));
}
