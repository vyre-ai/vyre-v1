// Hidden skips (issue 908). A test file that is not named *.heavy.test.ts and gates a test on an environment flag (process.env.NAME === "1") only runs where something sets that flag.
// The slow shards run these files without it, so the gated tests are skipped and the shard still passes. Every such file must be named, by its path, in a workflow job that sets the flag.
// A flag that only switches a mode (it rewrites a baseline, it makes a missing browser fail) gates nothing and is listed in MODES below, with the reason, when its message happens to quote NAME=1.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wfDir = path.join(root, ".github/workflows");

/** Flags that gate no test: they switch a mode. */
const MODES: Record<string, string> = {
  UPDATE_SHARED_TIME: "rewrites scripts/lint/shared-time.baseline.json; the test runs either way",
  UPDATE_ONE_COMPONENT:
    "rewrites scripts/lint/one-component.baseline.json (it lowers, never raises); the test runs either way",
  UPDATE_ONE_NAME: "rewrites scripts/lint/one-name.baseline.json; the test runs either way",
  UPDATE_SYSTEM_WORDS: "rewrites scripts/lint/system-words.baseline.json; the test runs either way",
};

/**
 * Files that gate on a flag no per-push job can set. One entry only; another file goes on this list only with the lead's say-so. The test below fails when an entry names a file that is gone or no longer gates on its flag.
 */
export const EXCEPTIONS: Array<{ file: string; flag: string; reason: string; runsAt: string }> = [
  {
    file: "test/hooks.cli.live.test.ts",
    flag: "VYRE_HEAVY_DOCKER",
    reason: "needs real Claude Code and Codex sign-ins, which the public repository's CI does not hold",
    runsAt:
      "by hand in the release rehearsal (team/v1 release checklist), never in per-push CI; the command is at the bottom of team/v1/HIDDEN-SKIPS-2026-11-11.md",
  },
];

type Job = { file: string; name: string; text: string };

/** The jobs of every workflow: two-space job keys under jobs:, as scripts/workflows.test.ts reads them. */
export function jobsOf(files: Array<{ file: string; text: string }>): Job[] {
  const out: Job[] = [];
  for (const f of files) {
    const lines = f.text.split("\n");
    const start = lines.findIndex((l) => l === "jobs:");
    let cur: { name: string; body: string[] } | null = null;
    const flush = (): void => {
      if (cur) out.push({ file: f.file, name: cur.name, text: cur.body.join("\n") });
    };
    for (const l of start < 0 ? [] : lines.slice(start + 1)) {
      const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
      if (m) {
        flush();
        cur = { name: m[1]!, body: [] };
      } else cur?.body.push(l);
    }
    flush();
  }
  return out;
}

/**
 * The flags a test file skips on: it compares the flag with "1" (process.env["NAME"] === "1" or process.env.NAME === "1") and says so in a skip reason, a quoted string holding NAME=1 ("needs NAME=1 ...").
 * A flag that only switches a mode (VYRE_REQUIRE_CHROME makes a missing browser fail, VYRE_GOLDEN_WRITE rewrites a file) has no such string and is not a skip gate.
 */
export function flagsOf(source: string): string[] {
  const code = source
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");
  const names = new Set<string>();
  for (const m of code.matchAll(/process\.env(?:\["([A-Z][A-Z0-9_]*)"\]|\.([A-Z][A-Z0-9_]*))\s*===\s*["']1["']/g)) {
    const name = (m[1] ?? m[2])!;
    if (new RegExp(`["'\`][^"'\`\\n]*\\b${name}=1`).test(code)) names.add(name);
  }
  return [...names].sort();
}

/** Files (and flags) that no job covers: a job covers a file when its text names the file's path and sets the flag (NAME: "1" or NAME=1). */
export function uncovered(
  files: Array<{ path: string; source: string }>,
  jobs: Job[],
  exceptions: typeof EXCEPTIONS = EXCEPTIONS,
): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (/\.heavy\.test\.[cm]?[jt]sx?$/.test(f.path) || f.path === "scripts/hidden-skips.test.ts") continue;
    if (!/^\s*(?:test|it)(?:\.\w+)?\(/m.test(f.source)) continue; // a kit other tests import (modules/sites/tests/deploy-kit.test.ts) holds no test of its own
    for (const flag of flagsOf(f.source)) {
      if (flag in MODES) continue;
      if (exceptions.some((e) => e.file === f.path && e.flag === flag)) continue;
      const sets = new RegExp(`(?:^|\\s)${flag}(?::\\s*["']?1["']?\\s*$|=1\\b)`, "m");
      if (!jobs.some((j) => j.text.includes(f.path) && sets.test(j.text)))
        out.push(`${f.path} gates a test on ${flag}=1, and no workflow job names it and sets the flag`);
    }
  }
  return out;
}

test("a job that names a file and sets its flag covers it; a file no job names, or a job that does not set the flag, does not", () => {
  const job = (text: string): Job => ({ file: "x.yml", name: "j", text });
  const src =
    'const ON = process.env["VYRE_HEAVY_DOCKER"] === "1"; const skip = ON ? false : "needs VYRE_HEAVY_DOCKER=1 (Docker)";\ntest("x", { skip }, () => {});';
  const f = [{ path: "test/a.live.test.ts", source: src }];
  assert.deepEqual(uncovered(f, []), [
    "test/a.live.test.ts gates a test on VYRE_HEAVY_DOCKER=1, and no workflow job names it and sets the flag",
  ]);
  assert.equal(
    uncovered(f, [job('        env:\n          VYRE_HEAVY_DOCKER: "1"\n        run: node --files test/a.live.test.ts')])
      .length,
    0,
  );
  assert.equal(
    uncovered(f, [job("        run: VYRE_HEAVY_DOCKER=1 node scripts/test-run.ts --files test/a.live.test.ts")]).length,
    0,
  );
  assert.equal(
    uncovered(f, [job("        run: node --files test/a.live.test.ts")]).length,
    1,
    "named but the flag is not set",
  );
  assert.equal(
    uncovered(f, [job('        env:\n          VYRE_HEAVY_DOCKER: "1"\n        run: node --files test/other.test.ts')])
      .length,
    1,
    "the flag is set but the file is not named",
  );
  assert.equal(
    uncovered([{ path: "test/b.heavy.test.ts", source: src }], []).length,
    0,
    "a .heavy. file is the heavy job's own",
  );
  assert.deepEqual(
    flagsOf(
      'process.env.FOO_1 === "1"; const s = "needs FOO_1=1"; process.env["BAR"] === "1"; process.env["BAR"] !== "1"',
    ),
    ["FOO_1"],
    "BAR has no skip reason: it is a mode, not a gate",
  );
  assert.deepEqual(flagsOf('// needs `FOO_1=1`\nprocess.env.FOO_1 === "1";'), [], "a comment is not a skip reason");
});

test("every test file outside *.heavy.test.ts that gates a test on an environment flag is run, with the flag set, by a workflow job", () => {
  const tracked = execFileSync("git", ["ls-files", "*.test.ts", "*.test.tsx", "*.test.mjs"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter(Boolean);
  const files = tracked
    .filter((p) => fs.existsSync(path.join(root, p)))
    .map((p) => ({ path: p, source: fs.readFileSync(path.join(root, p), "utf8") }));
  const jobs = jobsOf(
    fs
      .readdirSync(wfDir)
      .filter((f) => /\.ya?ml$/.test(f))
      .sort()
      .map((f) => ({ file: f, text: fs.readFileSync(path.join(wfDir, f), "utf8") })),
  );
  assert.deepEqual(uncovered(files, jobs), []);
});

// The test above is content with any workflow, and check.yml does not run for 2.0. What the release does not run itself never runs.
test("every Docker-gated live test is run by a workflow the release calls, or by the walks it waits for", () => {
  const read = (f: string) => ({ file: f, text: fs.readFileSync(path.join(wfDir, f), "utf8") });
  const release = read("release.yml");
  const called = [...release.text.matchAll(/^ {4}uses: \.\/\.github\/workflows\/([a-z-]+\.yml)$/gm)].map((m) => m[1]!);
  const files = execFileSync("git", ["ls-files", "*.live.test.ts", "*.proxy.test.ts"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((p) => p !== "" && fs.existsSync(path.join(root, p)))
    .map((p) => ({ path: p, source: fs.readFileSync(path.join(root, p), "utf8") }))
    .filter((f) => flagsOf(f.source).some((x) => x === "VYRE_HEAVY_DOCKER" || x === "VYRE_REQUIRE_DOCKER_TESTS"));
  assert.ok(files.length > 10, "the Docker-gated files were not found");
  // shots.yml is not called: the release's shots gate refuses a release whose walks did not pass
  const jobs = jobsOf([release, read("shots.yml"), ...called.map(read)]);
  assert.deepEqual(uncovered(files, jobs), []);
});

test("the exception list holds exactly the one agreed entry, and each entry names a file that still exists and still gates on its flag", () => {
  assert.deepEqual(
    EXCEPTIONS.map((e) => e.file),
    ["test/hooks.cli.live.test.ts"],
    "another file goes on the list only with the lead's say-so",
  );
  for (const e of EXCEPTIONS) {
    const p = path.join(root, e.file);
    assert.ok(fs.existsSync(p), `${e.file} no longer exists: remove its entry`);
    assert.ok(
      flagsOf(fs.readFileSync(p, "utf8")).includes(e.flag),
      `${e.file} no longer gates on ${e.flag}: remove its entry`,
    );
    assert.ok(e.reason !== "" && e.runsAt !== "", `${e.file} names its reason and where it does run`);
  }
});

test("an exception covers its file and flag only", () => {
  const src =
    'process.env["VYRE_HEAVY_DOCKER"] === "1";\nconst skip = "needs VYRE_HEAVY_DOCKER=1";\ntest("x", { skip }, () => {});';
  const ex = [{ file: "test/z.live.test.ts", flag: "VYRE_HEAVY_DOCKER", reason: "r", runsAt: "w" }];
  assert.equal(uncovered([{ path: "test/z.live.test.ts", source: src }], [], ex).length, 0);
  assert.equal(
    uncovered([{ path: "test/y.live.test.ts", source: src }], [], ex).length,
    1,
    "another file is not excused",
  );
});
