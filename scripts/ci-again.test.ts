import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SHAKY } from "./ci-again.mjs";

const AGAIN = path.join(import.meta.dirname, "ci-again.mjs");

/** A stand-in runner: writes down how it was called and answers with the next prepared output and exit code. */
function shard(answers: { out: string; code: number }[], files: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-again-"));
  try {
    const runner = path.join(dir, "runner.mjs"), calls = path.join(dir, "calls"), summary = path.join(dir, "summary");
    fs.writeFileSync(runner, `import fs from "node:fs";
const calls = ${JSON.stringify(calls)};
const n = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\\n").length : 0;
fs.appendFileSync(calls, process.argv.slice(2).join(" ") + "\\n");
const a = ${JSON.stringify(answers)}[n];
console.log(a.out);
process.exitCode = a.code;
`);
    const r = spawnSync(process.execPath, [AGAIN, runner, "--slow", "--jobs", "2", "--files", ...files], { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary } });
    return { code: r.status, out: r.stdout, calls: fs.readFileSync(calls, "utf8").trim().split("\n"), summary: fs.existsSync(summary) ? fs.readFileSync(summary, "utf8") : "" };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const B = Object.keys(SHAKY)[0]!;
const F = ["a.test.ts", B, "c.test.ts", "d.test.ts", "e.test.ts"];
const red = (...f: string[]) => ({ out: [...f.map((x) => `FAIL ${x} 12 ms\n✖ it broke`), `${F.length} files, ${f.length} failed, 0 with skipped tests`].join("\n"), code: 1 });
const green = { out: "1 files, 0 failed, 0 with skipped tests", code: 0 };

test("a green shard runs once", () => {
  const r = shard([green], F);
  assert.equal(r.code, 0);
  assert.equal(r.calls.length, 1);
  assert.equal(r.summary, "");
});

test("only the file that failed is tried again, alone, and the run says which test is shaky", () => {
  const r = shard([red(B), green], F);
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls, [`--slow --jobs 2 --files ${F.join(" ")}`, `--slow --jobs 1 --files ${B}`]);
  assert.ok(r.out.split("\n").some((l) => l.startsWith("::warning title=shaky test::") && l.includes(B)));
  assert.ok(r.summary.includes(B));
});

test("a file that fails twice stops the release, and there is no third try", () => {
  const r = shard([red(B), red(B), green], F);
  assert.equal(r.code, 1);
  assert.equal(r.calls.length, 2);
  assert.equal(r.summary, "");
});

test("the first red stands when it is not only a file on the list: a file that was not run, a runner that died, a count that does not match, a file that is not on the list", () => {
  const b = red(B);
  for (const [why, first] of Object.entries({
    "not run": { ...b, out: `NOT RUN c.test.ts (it is slow)\n${b.out}` },
    died: { out: `FAIL ${B} 12 ms`, code: 1 },
    count: { out: `FAIL ${B} 12 ms\n5 files, 2 failed, 0 with skipped tests`, code: 1 },
    "a file nobody asked for": { out: "FAIL z.test.ts 12 ms\n5 files, 1 failed, 0 with skipped tests", code: 1 },
    "not on the list": red("a.test.ts"),
    "one on the list and one not": red("a.test.ts", B),
  })) {
    const r = shard([first, green], F);
    assert.equal(r.code, 1, why);
    assert.equal(r.calls.length, 1, why);
  }
});

test("every file on the list exists and says why", () => {
  for (const [file, why] of Object.entries(SHAKY)) {
    assert.ok(fs.existsSync(path.join(import.meta.dirname, "..", file)), file);
    assert.ok(why.length > 20, file);
  }
});
