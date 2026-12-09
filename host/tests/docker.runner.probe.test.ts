// On a Linux server the sites runner alone holds Docker's socket, so vyred has no socket and no docker command of its own. The health probe asks the runner over its Unix socket for Docker's version
// (issue 951: health said "Docker is not installed" on a server where Docker was up). A Mac or a single-container install keeps the socket and CLI path.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { dockerVersionViaRunner } from "../src/platform/index.ts";
import type { Platform } from "../src/platform/index.ts";
import { docker } from "../src/platform/probes.ts";

/** A platform with no Docker socket and no docker command: what vyred sees inside its container on a Linux server. */
const bare = (): Platform => ({
  os: "linux",
  hostname: "server",
  run: () => Promise.resolve({ code: 127, stdout: "", stderr: "not found" }),
  freeBytes: () => null,
  readFile: () => null,
  dockerVersion: () => Promise.resolve(null),
  now: () => Date.now(),
});

async function runner(handler: http.RequestListener): Promise<{ sock: string; close(): Promise<void> }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-runner-"));
  const sock = path.join(dir, "runner.sock");
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(sock, r));
  return {
    sock,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => {
          fs.rmSync(dir, { recursive: true, force: true });
          r();
        });
      }),
  };
}

test("no socket and no CLI, but the sites runner answers: Docker is healthy", async () => {
  const seen: string[] = [];
  const s = await runner((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ Version: "27.3.1" }));
  });
  try {
    const r = await docker(bare(), (ms) => dockerVersionViaRunner({ socketPath: s.sock, token: () => "tok" }, ms));
    assert.equal(r.state, "healthy");
    assert.match(r.detail ?? "", /Docker 27\.3\.1 answers/);
    assert.deepEqual(seen, ["GET /version Bearer tok"], "one request, with the runner's token");
  } finally {
    await s.close();
  }
});

test("no socket and no CLI, and the runner does not answer: down, and the sentence names the runner", async () => {
  const gone = await runner((_q, res) => res.end("{}"));
  await gone.close(); // nobody listens
  const refused = await docker(bare(), (ms) =>
    dockerVersionViaRunner({ socketPath: gone.sock, token: () => "tok" }, ms),
  );
  assert.equal(refused.state, "down");
  assert.match(refused.detail ?? "", /sites runner/);
  const wrong = await runner((_q, res) => {
    res.statusCode = 401;
    res.end('{"error":"the sites runner needs its token"}');
  });
  try {
    const r = await docker(bare(), (ms) => dockerVersionViaRunner({ socketPath: wrong.sock, token: () => "no" }, ms));
    assert.equal(r.state, "down");
    assert.match(r.detail ?? "", /sites runner/);
  } finally {
    await wrong.close();
  }
  const timedOut = await docker(bare(), () => Promise.resolve({ error: "timeout" }));
  assert.equal(timedOut.state, "down");
  assert.match(timedOut.detail ?? "", /sites runner did not answer within 4 seconds/);
});

test("without a runner the answer is what it was: no socket and no CLI says Docker is not installed", async () => {
  const r = await docker(bare());
  assert.equal(r.state, "down");
  assert.match(r.detail ?? "", /not installed/);
});

test("a machine with its own socket never asks the runner", async () => {
  let asked = 0;
  const p: Platform = { ...bare(), dockerVersion: () => Promise.resolve({ version: "27.1.1" }) };
  const r = await docker(p, () => {
    asked++;
    return Promise.resolve({ error: "down" });
  });
  assert.equal(r.state, "healthy");
  assert.equal(asked, 0);
});

test("a machine with a CLI but no socket and a runner that is silent still trusts the CLI", async () => {
  const p: Platform = { ...bare(), run: () => Promise.resolve({ code: 0, stdout: "26.0.0\n", stderr: "" }) };
  const r = await docker(p, () => Promise.resolve({ error: "down" }));
  assert.equal(r.state, "healthy");
  assert.match(r.detail ?? "", /Docker 26\.0\.0 answers/);
});
