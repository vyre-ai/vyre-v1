// @reads /scripts/test-run.mjs
// @reads /scripts/test-run.ts
// @reads /scripts/lib/skips.mjs
// A skipped test did not run, so no runner may call its file ok. Until 23 Dec 2026 one tiny test that passed beside them hid every skipped browser walk in the file: 24 files read as ok and had never run.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const RUNNERS = ["scripts/test-run.mjs", "scripts/test-run.ts"];
let dir = "";

/** A small repository of its own with both runners in it, so the files under test are not files of ours. */
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "runner-skips-"));
  fs.cpSync(path.join(root, "scripts/lib"), path.join(dir, "scripts/lib"), { recursive: true });
  fs.cpSync(path.join(root, "kernel/src/clock"), path.join(dir, "kernel/src/clock"), { recursive: true }); // the runner takes the time from it
  fs.mkdirSync(path.join(dir, "scripts/shots"), { recursive: true });
  for (const f of [...RUNNERS, "scripts/shots/ensure-deps.mjs"]) fs.copyFileSync(path.join(root, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, "test"));
  fs.writeFileSync(path.join(dir, "test/slow.json"), "[]");
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  const file = (name: string, ...tests: string[]) =>
    fs.writeFileSync(path.join(dir, "test", name), ['import test from "node:test";', ...tests, ""].join("\n"));
  const runs = 'test("a tiny helper test", () => {});';
  const skips = 'test("the walk", { skip: "no built web app" }, () => {});';
  file("full.test.ts", runs);
  file("part.test.ts", runs, skips);
  file("none.test.ts", skips);
  file("listed.test.ts", skips);
  fs.writeFileSync(path.join(dir, "test/not-run.txt"), "test/listed.test.ts\ta made case\n");
  file("slow.live.test.ts", runs);
  spawnSync("git", ["init", "-q"], { cwd: dir });
  spawnSync("git", ["add", "-A"], { cwd: dir });
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** One run of a runner. `passes` names its store of saved passes: cases run side by side, so each has its own. */
const run = async (
  passes: string,
  runner: string,
  ...args: string[]
): Promise<{ status: number | null; out: string }> => {
  const env: NodeJS.ProcessEnv = { ...process.env, VYRE_PASS_CACHE: path.join(dir, passes) };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [runner, ...args], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
  child.stderr.setEncoding("utf8").on("data", (d: string) => (out += d));
  const status = await new Promise<number | null>((done, fail) => child.on("error", fail).on("close", done));
  return { status, out };
};

describe("both runners", { concurrency: 4 }, () => {
  for (const runner of RUNNERS) {
    test(`${runner}: only a file whose tests all ran is ok; the others say what did not run; one that ran nothing fails unless listed`, async () => {
      const files = ["--files", "test/full.test.ts", "test/part.test.ts", "test/none.test.ts"];
      const unlisted = await run(`${path.basename(runner)}-unlisted`, runner, ...files);
      assert.equal(unlisted.status, process.platform === "linux" ? 1 : 0, unlisted.out);
      if (process.platform === "linux") assert.match(unlisted.out, /test\/none\.test\.ts: none of its tests ran/);
      // listed.test.ts is on test/not-run.txt: it prints skip and the run passes
      const r = await run(`${path.basename(runner)}-listed`, runner, "--files", "test/full.test.ts", "test/listed.test.ts");
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /^skip test\/listed\.test\.ts \(no built web app\)$/m);
      assert.match(unlisted.out, /^ok +test\/full\.test\.ts/m);
      assert.match(unlisted.out, /^part test\/part\.test\.ts \(1 of its tests did not run: no built web app\)$/m);
    });

    test(`${runner}: a partly skipped pass is not replayed as ok the second time`, async () => {
      await run(`${path.basename(runner)}-replay`, runner, "--files", "test/part.test.ts");
      const again = await run(`${path.basename(runner)}-replay`, runner, "--files", "test/part.test.ts");
      assert.match(again.out, /^part test\/part\.test\.ts/m);
      assert.doesNotMatch(again.out, /^ok /m);
    });

    test(`${runner}: with --no-skip one skipped test fails the run and is named`, async () => {
      const r = await run(`${path.basename(runner)}-no-skip`, runner, "--no-skip", "--files", "test/part.test.ts");
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /^FAIL test\/part\.test\.ts/m);
      assert.match(r.out, /the walk .*no built web app/);
      assert.equal(
        (await run(`${path.basename(runner)}-no-skip`, runner, "--no-skip", "--files", "test/full.test.ts")).status,
        0,
      );
    });

    test(`${runner}: a named file the run leaves out fails the run, also beside one that ran; --rest-ok lets it pass`, async () => {
      for (const left of ["test/slow.live.test.ts", "test/gone.test.ts"]) {
        const r = await run(`${path.basename(runner)}-left-out`, runner, "--files", "test/full.test.ts", left);
        assert.equal(r.status, 1, r.out);
        assert.ok(r.out.includes(`NOT RUN ${left}`), r.out);
        assert.equal(
          (await run(`${path.basename(runner)}-left-out`, runner, "--rest-ok", "--files", "test/full.test.ts", left))
            .status,
          0,
        );
      }
    });

    test(`${runner}: asked for files and given none is a failure, not 0 failed`, async () => {
      const r = await run(`${path.basename(runner)}-nothing`, runner, "--files");
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /NOTHING RAN/);
    });
  }
});
