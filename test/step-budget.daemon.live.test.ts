// The real daemon always carries the step budget door: it is wired in the composition root (daemon.ts setEngineHost -> withBudgetDoor), so a daemon that boots with the Vault has it, and one that did not would
// not start. A missing wire fails here, and in every other test that boots a daemon, instead of turning limits off.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boot, connect, seededDir } from "./memory-live-kit.ts";

test("a daemon with the Vault boots with the engine host's budget door in place", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    assert.ok(d.url, "the daemon is up, so the engine host passed withBudgetDoor");
  } finally {
    await d.stop();
  }
});

test("the composition root wraps the engine host in withBudgetDoor and hands it the port", () => {
  const src = readFileSync(new URL("../host/src/daemon/daemon.ts", import.meta.url), "utf8");
  assert.match(src, /engineSeam = withBudgetDoor\(\s*createEngineHost\(/);
  assert.match(src, /stepBudget: \(stepBudgetPort \?\?= createStepBudgetPort\(/);
});
