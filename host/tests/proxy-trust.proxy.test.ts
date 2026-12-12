// A booted daemon behind a real proxy container (Caddy, the proxy this product ships): the proxy sits on Docker's bridge, so the daemon sees every request from a peer that is NOT loopback, exactly
// as it does behind a tunnel or Docker's published port. Proves, with the real routes and the real gateway:
//   - not told to trust that hop (the state of a Space behind a tunnel before VYRE_TRUSTED_PROXIES): the Space's key door refuses ("over https only"), and every visitor shares one sign-in bucket;
//   - told to trust it: the key door answers (status 200, unlock 204) over forwarded https, two client addresses get two sign-in buckets, and the right-most untrusted address is the caller;
//   - a request from a peer outside the trusted block, carrying the same headers, is still refused and still shares one bucket.
// Needs Docker and the Caddy image the server ships (pinned by digest in images/vyred/compose.server.yml). Without Docker it says so and skips; set VYRE_REQUIRE_DOCKER_TESTS=1 (CI does) to make that a failure instead.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { NO_TRUST, setTrust } from "../src/daemon/proxy-trust.ts";
import { issueSessionToken } from "../src/daemon/session.ts";
import { caddyFetch, seededDirFrom } from "./daemon-boot-rig.ts";

const seededDir = seededDirFrom(bootCore);
let TOKEN = "";

// The Caddy the server ships, by digest, read from the compose file so the test and the server never name different images.
const CADDY = ((): string => {
  const compose = fs.readFileSync(new URL("../../images/vyred/compose.server.yml", import.meta.url), "utf8");
  const m = /^\s*image:\s*(caddy:\S+@sha256:[0-9a-f]{64})\s*$/m.exec(compose);
  if (!m) throw new Error("images/vyred/compose.server.yml names no pinned caddy image");
  return m[1]!;
})();

const sh = (cmd: string, args: string[]): string =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function dockerReady(): string | null {
  try {
    sh("docker", ["info", "--format", "{{.ServerVersion}}"]);
    sh("docker", ["image", "inspect", CADDY]);
    return null;
  } catch (e) {
    return `Docker or the shipped Caddy image (${CADDY}) is missing here (${String((e as Error).message).split("\n")[0]})`;
  }
}
const missing = dockerReady();
if (missing && process.env["VYRE_REQUIRE_DOCKER_TESTS"] === "1") throw new Error(`proxy test cannot run: ${missing}`);
const skip = missing ? `${missing}; the proxy test did not run` : false;

const bridgeSubnet = (): string =>
  sh("docker", ["network", "inspect", "bridge", "-f", "{{range .IPAM.Config}}{{.Subnet}}{{end}}"]);

async function bootBehind(trust: string): Promise<Daemon> {
  const dir = seededDir();
  const d = await startDaemon({
    config: loadConfig(
      ["--data-dir", dir, "--port", "0", "--host", "0.0.0.0", "--address", "team.example.com"],
      trust ? { VYRE_TRUSTED_PROXIES: trust } : {},
      "1.2.3",
    ),
    platform: fakePlatform({
      os: "linux",
      hostname: "proxy-test",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  // the owner signed in on one device: the rows sign-in writes, and the token the device holds (what the key door needs: a device session, never the admin token)
  const now = Date.now();
  d.db!.run(
    `INSERT INTO devices_device (id, person, name, class, epoch, lastSeenAt, location, revokedAt, version, updated_at, deleted_at) VALUES (?, ?, ?, 'desktop', 0, ?, NULL, NULL, 0, ?, NULL)`,
    "dev_proxy_test",
    "usr_olivia",
    "Proxy test",
    now,
    now,
  );
  d.db!.run(
    `INSERT INTO devices_session (id, person, kind, principal_kind, device_id, started_at, last_seen_at, location, revoked_at) VALUES (?, ?, 'device', 'person', ?, ?, ?, NULL, NULL)`,
    "ses_proxy_test",
    "usr_olivia",
    "dev_proxy_test",
    now,
    now,
  );
  TOKEN = issueSessionToken(d.db!, "ses_proxy_test");
  return d;
}

/** Caddy in a container, on the default bridge, in front of the daemon on this machine. The client's address is whatever the request's X-Test-Client says, written as X-Forwarded-For, the way an edge would. */
function proxyFor(port: number): { url: string; stop(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-proxy-"));
  fs.writeFileSync(
    path.join(dir, "Caddyfile"),
    `{\n\tauto_https off\n\tadmin off\n}\n:8080 {\n\treverse_proxy host.docker.internal:${port} {\n\t\theader_up X-Forwarded-For {http.request.header.X-Test-Client}\n\t\theader_up X-Forwarded-Proto https\n\t}\n}\n`,
  );
  const id = sh("docker", [
    "run",
    "-d",
    "--rm",
    "--add-host",
    "host.docker.internal:host-gateway",
    "-p",
    "127.0.0.1::8080",
    "-v",
    `${dir}/Caddyfile:/etc/caddy/Caddyfile:ro`,
    CADDY,
  ]);
  const hostPort = sh("docker", ["port", id, "8080/tcp"]).split("\n")[0]!.split(":").pop();
  return {
    url: `http://127.0.0.1:${hostPort}`,
    stop: () => {
      try {
        sh("docker", ["rm", "-f", id]);
      } catch {
        /* already gone */
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const portOf = (d: Daemon): number => Number(new URL(d.url).port);
async function until(url: string): Promise<void> {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${url}/healthz`)).status === 200) return;
    } catch {
      /* the proxy is still starting */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("the proxy never answered");
}
const call = (url: string, p: string, body: unknown, client: string, auth = true) =>
  fetch(`${url}${p}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-test-client": client,
      ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: JSON.stringify(body),
  });
const badSignIn = (url: string, client: string) =>
  call(
    url,
    "/v1/identity/sign_in",
    { username: "nobody-here", password: "wrong", deviceName: "t", deviceClass: "web" },
    client,
    false,
  );
const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString("base64");

test(
  "behind a proxy the server was not told about: the key door refuses and every visitor shares one sign-in bucket",
  { skip },
  async () => {
    const d = await bootBehind("");
    const proxy = proxyFor(portOf(d));
    try {
      await until(proxy.url);
      const status = await call(proxy.url, "/vault/key/status", {}, "203.0.113.1");
      assert.equal(status.status, 403);
      assert.match(await status.text(), /over https only/);
      // ten wrong sign-ins from client A use up the one bucket every visitor shares; client B, a different address, is limited too
      const seen: number[] = [];
      for (let i = 0; i < 10; i++) seen.push((await badSignIn(proxy.url, "203.0.113.1")).status);
      assert.ok(
        seen.every((s) => s === 401),
        `first ten answer 401: ${seen}`,
      );
      assert.equal(
        (await badSignIn(proxy.url, "203.0.113.2")).status,
        429,
        "client B is limited by client A's tries: one shared bucket",
      );
    } finally {
      proxy.stop();
      await d.stop();
      setTrust(NO_TRUST);
    }
  },
);

test(
  "behind a proxy the admin trusted: the key door answers over forwarded https, two client addresses get two buckets",
  { skip },
  async () => {
    const d = await bootBehind(bridgeSubnet());
    const proxy = proxyFor(portOf(d));
    try {
      await until(proxy.url);
      const status = await call(proxy.url, "/vault/key/status", {}, "203.0.113.1");
      assert.equal(status.status, 200, await status.clone().text());
      const unlock = await call(proxy.url, "/vault/key/unlock", { key: KEY }, "203.0.113.1");
      assert.equal(unlock.status, 204, "unlock answers 204, nothing in the body");
      const held = await call(proxy.url, "/vault/key/status", {}, "203.0.113.1");
      assert.equal(held.status, 200);
      assert.equal(((await held.json()) as { held?: boolean }).held, true, "the key is held for this session");
      await call(proxy.url, "/vault/key/lock", {}, "203.0.113.1");
      const seen: number[] = [];
      for (let i = 0; i < 10; i++) seen.push((await badSignIn(proxy.url, "203.0.113.1")).status);
      assert.ok(
        seen.every((s) => s === 401),
        `first ten answer 401: ${seen}`,
      );
      assert.equal((await badSignIn(proxy.url, "203.0.113.1")).status, 429, "client A is limited on the eleventh");
      assert.equal((await badSignIn(proxy.url, "203.0.113.2")).status, 401, "client B has a bucket of their own");
      // a visitor who writes their own X-Forwarded-For through the proxy cannot pick a bucket: the proxy's entry (the right-most) is the caller
      const spoof = await badSignIn(proxy.url, "198.51.100.77, 203.0.113.1");
      assert.equal(
        spoof.status,
        429,
        "the left-most entry is the visitor's word and is not used: this is client A's bucket",
      );
    } finally {
      proxy.stop();
      await d.stop();
      setTrust(NO_TRUST);
    }
  },
);

test("the same requests from a peer outside the trusted block are still refused", { skip }, async () => {
  // the block names a network the proxy is not on: the proxy's own address is a stranger to this server
  const d = await bootBehind("10.254.0.0/16");
  const proxy = proxyFor(portOf(d));
  try {
    await until(proxy.url);
    const status = await call(proxy.url, "/vault/key/status", {}, "203.0.113.1");
    assert.equal(status.status, 403);
    assert.match(await status.text(), /over https only/);
    for (let i = 0; i < 10; i++) await badSignIn(proxy.url, "203.0.113.1");
    assert.equal((await badSignIn(proxy.url, "203.0.113.2")).status, 429, "still one shared bucket");
    const hz = (await (await fetch(`${proxy.url}/healthz`)).json()) as { proxy?: { untrusted_forwarded?: number } };
    assert.ok(
      (hz.proxy?.untrusted_forwarded ?? 0) > 0,
      "healthz counts the forwarded headers it did not trust, for the doctor",
    );
  } finally {
    proxy.stop();
    await d.stop();
    setTrust(NO_TRUST);
  }
});
