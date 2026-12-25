// Real daemon boundary: packaged origin permission never substitutes for bearer authentication.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootSpace } from "../../app/tests/real-app-harness.test.ts";
import { desktopCors, packagedOrigin } from "../../../host/src/daemon/desktop-cors.ts";
test("Only exact packaged origins are accepted, with no URL normalization widening", () => {
  for (const origin of ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"])
    assert.equal(packagedOrigin(origin), true);
  for (const origin of [
    undefined,
    "null",
    "https://evil.example",
    "http://localhost",
    "http://127.0.0.1",
    "http://tauri.localhost:80",
    "http://tauri.localhost/",
    "http://tauri.localhost.evil",
    "http://tauri.localhost@evil.example",
    "TAURI://localhost",
  ])
    assert.equal(packagedOrigin(origin), false);
});
test("Actual packaged preflight and authenticated API work; malicious origin gets no CORS and private reads still need auth", async () => {
  const space = await bootSpace();
  try {
    for (const origin of ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]) {
      const pre = await fetch(space.url + "/v1/spaces/get", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization, content-type, idempotency-key, x-vyre-trace",
        },
      });
      assert.equal(pre.status, 204);
      assert.equal(pre.headers.get("access-control-allow-origin"), origin);
      assert.equal(pre.headers.get("access-control-max-age"), "600", "remembered, or each question to a server far away takes two visits");
      assert.equal(pre.headers.get("access-control-allow-credentials"), null);
      assert.match(pre.headers.get("vary") ?? "", /Origin/);
      const read = await fetch(space.url + "/v1/spaces/get", {
        method: "POST",
        headers: { origin, authorization: `Bearer ${space.token}`, "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(read.status, 200);
      assert.equal(read.headers.get("access-control-allow-origin"), origin);
      const anon = await fetch(space.url + "/v1/spaces/get", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: "{}",
      });
      assert.ok([401, 403].includes(anon.status));
    }
    for (const origin of [
      "https://evil.example",
      "http://localhost:8421",
      "http://tauri.localhost:80",
      "tauri://localhost.evil",
    ]) {
      const response = await fetch(space.url + "/v1/spaces/get", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization, content-type",
        },
      });
      assert.equal(response.headers.get("access-control-allow-origin"), null);
    }
    for (const headers of [
      { "access-control-request-method": "TRACE" },
      { "access-control-request-method": "POST", "access-control-request-headers": "x-arbitrary-power" },
    ]) {
      const response = await fetch(space.url + "/v1/spaces/get", {
        method: "OPTIONS",
        headers: { origin: "tauri://localhost", ...headers },
      });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("access-control-max-age"), null, "a no is never remembered");
      assert.equal(response.headers.get("access-control-allow-origin"), null);
    }
    const stop = await fetch(space.url + "/local/daemon/stop", {
      method: "OPTIONS",
      headers: { origin: "tauri://localhost", "access-control-request-method": "POST" },
    });
    assert.equal(stop.headers.get("access-control-allow-origin"), null);
  } finally {
    await space.stop();
    fs.rmSync(space.dir, { recursive: true, force: true });
  }
});
test("/healthz carries the packaged origin, so the desktop app can tell a Space server on a vyre.run name from a relay address; any other origin gets nothing", () => {
  const run = (url: string, origin?: string) => {
    const set: Record<string, string> = {};
    const req = { url, method: "GET", headers: origin ? { origin } : {} };
    const res = {
      setHeader(k: string, v: string) {
        set[k.toLowerCase()] = v;
      },
      writeHead() {},
      end() {},
    };
    const handled = desktopCors(req as never, res as never);
    return { handled, set };
  };
  for (const origin of ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]) {
    const r = run("/healthz", origin);
    assert.equal(r.handled, false, "the daemon still answers it");
    assert.equal(r.set["access-control-allow-origin"], origin);
  }
  for (const origin of ["https://evil.example", undefined]) {
    assert.equal(run("/healthz", origin).set["access-control-allow-origin"], undefined);
  }
  assert.equal(
    run("/healthzz", "tauri://localhost").set["access-control-allow-origin"],
    undefined,
    "only /healthz itself",
  );
  assert.equal(run("/local/daemon/stop", "tauri://localhost").set["access-control-allow-origin"], undefined);
});
