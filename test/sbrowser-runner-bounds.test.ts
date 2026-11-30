// The Space browser's create body passes the runner's own bounds on a host whose memory has a fraction of a megabyte, with a real-shaped Space id (rc.44 refusals found on real servers, 30 Nov).
import test from "node:test";
import assert from "node:assert/strict";
import { browserContainerConfig, hostMemoryMb } from "../modules/computers/sbrowser/docker.ts";
import { sbrowserBody, sbrowserHost } from "../host/src/sites-runner/computers-policy.ts";

test("the container the daemon asks for is inside the runner's bound on any host memory, fractions of a megabyte included", () => {
  const MB = 1048576;
  const name = "vyre-sbrowser-spc_2a7c98c337e1dfd2e05e1aab";
  for (const bytes of [
    16375612 * 1024,
    8131768 * 1024,
    15991.8 * MB,
    15991.2 * MB,
    8192 * MB,
    4096.5 * MB,
    2048.99 * MB,
  ]) {
    const cfg = browserContainerConfig(
      {
        name,
        image: "ghcr.io/vyre-ai/vyre-browser@sha256:" + "a".repeat(64),
        runner: { ingress: "vyre-server-vyred-1" },
        host: { memoryMb: hostMemoryMb(bytes), cpus: 8 },
      },
      undefined,
    );
    const v = sbrowserBody(name, cfg, { memoryBytes: bytes });
    assert.ok("body" in v, `host ${bytes / MB} MB: ${"why" in v ? v.why : ""}`);
  }
  assert.equal(typeof sbrowserHost().memoryBytes, "number");
});
