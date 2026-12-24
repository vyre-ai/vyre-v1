// Run only by scripts/test-runners-marker.test.ts (VYRE_MARKER_PROBE=1): what a test file sees inside a test runner.
import { test } from "node:test";
import assert from "node:assert/strict";

test("inside a test runner the marker, the accept mode and the local images are set", { skip: process.env.VYRE_MARKER_PROBE !== "1" }, () => {
  assert.equal((globalThis as Record<symbol, unknown>)[Symbol.for("vyre.test-runner")], true);
  assert.equal(process.env.VYRE_TEST_KEY_CHECK, "accept");
  assert.match(process.env.NODE_OPTIONS ?? "", /test-marker\.mjs/);
  assert.equal(process.env.VYRE_AGENT_COMPUTER_IMAGE, "vyre/agent-computer:1");
  assert.equal(process.env.VYRE_SPACE_BROWSER_IMAGE, "vyre/space-browser:1");
  assert.equal(process.env.VYRE_WORKSPACE_IMAGE, "vyre/agent-workspace:1");
});
