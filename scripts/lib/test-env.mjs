// The environment a test file runs in, one place for both runners (scripts/test-run.ts and scripts/test-run.mjs).
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MARKER = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "test-marker.mjs")).href;

/** A copy of env with what a test file needs, the same for both runners:
 *  - NODE_TEST_CONTEXT dropped: a runner started from inside `node --test` must not hand its context on, or the file runs as a subtest.
 *  - a key is accepted without asking a real provider (host/src/seams/vault.ts); the accept mode is honoured only with the marker below.
 *  - the marker product code reads to know it runs in the test runner (host/src/test-mode.ts), loaded through NODE_OPTIONS so a daemon a test starts as its own process carries it.
 *  - the images built on this computer, so a test daemon never asks a registry (no test reaches an outside service). Without a setting, a daemon whose version looks like a release
 *    asks ghcr.io/vyre-ai for that version's image (host/src/seams/release-images.ts): test/crew.local.live.test.ts boots version 1.2.3 and its agent computer could not start.
 *    The local build names are never fetched (sandbox/src/docker.ts fetchableImage), so a runner without the image fails with a plain line instead of pulling anything. */
export function testEnv(base) {
  const out = { ...base };
  delete out.NODE_TEST_CONTEXT;
  out.VYRE_TEST_KEY_CHECK ??= "accept";
  // a Space started by a test runs in development mode, without a license (kernel/src/license/dev.ts); a release build refuses this flag
  out.VYRE_DEV_LICENSE ??= "1";
  out.NODE_OPTIONS = `${out.NODE_OPTIONS ?? ""} --import=${MARKER}`.trim();
  out.VYRE_AGENT_COMPUTER_IMAGE ??= "vyre/agent-computer:1";
  out.VYRE_SPACE_BROWSER_IMAGE ??= "vyre/space-browser:1";
  out.VYRE_WORKSPACE_IMAGE ??= "vyre/agent-workspace:1";
  // every test server compiles the same source; shared, a start takes less than half as long
  out.NODE_COMPILE_CACHE ??= path.join(base.TMPDIR || os.tmpdir(), `vyre-compile-cache-${process.getuid?.() ?? 0}`);
  return out;
}
