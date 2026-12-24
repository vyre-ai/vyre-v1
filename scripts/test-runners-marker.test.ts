// Both test runners give a test file the same environment: the test-runner marker (so a live test that saves an AI key is not stopped by the real-provider guard) and the accept mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const probe = "scripts/lib/marker-probe.test.ts";
const env: NodeJS.ProcessEnv = { ...process.env, VYRE_MARKER_PROBE: "1", NODE_TEST_CONTEXT: "child-v8" };
delete env.NODE_OPTIONS;
delete env.VYRE_TEST_KEY_CHECK;
delete env.VYRE_AGENT_COMPUTER_IMAGE;
delete env.VYRE_SPACE_BROWSER_IMAGE;
delete env.VYRE_WORKSPACE_IMAGE;

function runner(script: string) {
  return spawnSync(process.execPath, [join(repo, "scripts", script), "--no-cache", "--files", probe], { cwd: repo, env, encoding: "utf8" });
}

for (const script of ["test-run.mjs", "test-run.ts"]) {
  test(`${script} sets the test-runner marker and the accept mode`, () => {
    const r = runner(script);
    assert.equal(r.status, 0, `${script} failed the probe:\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /ok\s+scripts\/lib\/marker-probe\.test\.ts/);
  });
}

test("testEnv drops the parent test context, keeps a value that is already set, and fills the rest", async () => {
  // node --test sets NODE_TEST_CONTEXT itself for the file it runs, so a file cannot tell if the runner dropped it; the shared function is checked directly
  const { testEnv } = await import("./lib/test-env.mjs");
  const out = testEnv({ NODE_TEST_CONTEXT: "child-v8", VYRE_WORKSPACE_IMAGE: "mine:2", NODE_OPTIONS: "--no-warnings" });
  assert.equal(out.NODE_TEST_CONTEXT, undefined);
  assert.equal(out.VYRE_WORKSPACE_IMAGE, "mine:2");
  assert.equal(out.VYRE_AGENT_COMPUTER_IMAGE, "vyre/agent-computer:1");
  assert.equal(out.VYRE_TEST_KEY_CHECK, "accept");
  assert.match(out.NODE_OPTIONS, /^--no-warnings --import=file:.*test-marker\.mjs$/);
});

test("both runners build a file's environment with testEnv, so they cannot drift", () => {
  for (const script of ["test-run.mjs", "test-run.ts"]) {
    const src = readFileSync(join(repo, "scripts", script), "utf8");
    assert.match(src, /import \{ testEnv \} from "\.\/lib\/test-env\.mjs"/, `${script} does not import testEnv`);
    assert.match(src, /env: testEnv\(|= testEnv\(/, `${script} does not use testEnv for the child's environment`);
  }
});

test("the probe fails outside a runner, so the two tests above prove something", () => {
  const plain: NodeJS.ProcessEnv = { ...env };
  delete plain.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ["--test", probe], { cwd: repo, env: plain, encoding: "utf8" });
  assert.notEqual(r.status, 0);
});
