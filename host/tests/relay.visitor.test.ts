// Each visitor on a relay name has a sign-in bucket of their own. The Worker adds the visitor's address to the channel's open message; the box stamps each request of that channel with it, vouched by the
// same MAC as a public request's, and the gateway's source rule reads it. A visitor's own header cannot do the same; an old Worker (no address) leaves the shared loopback bucket as before.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { serveStream } from "../src/seams/relay.ts";
import type { Channel, Stream } from "../src/seams/relay.ts";
import { PROOF_HEADER, proofFor, provesVisitor } from "../src/seams/visitor-proof.ts";
import { caddyFetch, seededDirFrom } from "./daemon-boot-rig.ts";

const seededDir = seededDirFrom(bootCore);

test("a stream opened with a visitor address carries it with its proof; one opened without carries none, and a forged one is replaced", async () => {
  const seen: http.IncomingHttpHeaders[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ ...req.headers });
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const open = async (visitor: string | null): Promise<http.IncomingHttpHeaders> => {
    const before = seen.length;
    const s: Stream = {
      id: 1,
      head: {
        method: "POST",
        path: "/v1/identity/sign_in",
        headers: { "x-vyre-visitor": "9.9.9.9", [PROOF_HEADER]: proofFor("9.9.9.9") },
      },
      body: [],
      bodyBytes: 0,
      ended: true,
    };
    const ch = {
      streams: new Map([[1, s]]),
      respond: () => undefined,
      write: () => undefined,
      end: () => undefined,
      reset: () => undefined,
    } as unknown as Channel;
    serveStream(s, ch, port, null, visitor);
    for (let i = 0; i < 100 && seen.length === before; i++) await new Promise((r) => setTimeout(r, 20));
    return seen[seen.length - 1]!;
  };
  try {
    const a = await open("203.0.113.5");
    assert.equal(a["x-vyre-visitor"], "203.0.113.5");
    assert.ok(provesVisitor("203.0.113.5", a[PROOF_HEADER]));
    const none = await open(null);
    assert.equal(
      none["x-vyre-visitor"],
      undefined,
      "an older relay: nothing is claimed, and the visitor's own header was removed",
    );
    assert.equal(none[PROOF_HEADER], undefined);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("two relay visitors get two sign-in buckets; a visitor without the relay's proof is the loopback bucket, and so is a channel with no address", async () => {
  const dir = seededDir();
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "relay-visitor",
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
  const url = d.url;
  const bad = (extra: Record<string, string>) =>
    fetch(`${url}/v1/identity/sign_in`, {
      method: "POST",
      headers: { "content-type": "application/json", ...extra },
      body: JSON.stringify({ username: "nobody-here", password: "wrong", deviceName: "t", deviceClass: "web" }),
    });
  const as = (ip: string) => ({ "x-vyre-visitor": ip, [PROOF_HEADER]: proofFor(ip) });
  try {
    for (let i = 0; i < 10; i++) assert.equal((await bad(as("203.0.113.1"))).status, 401, `try ${i}`);
    assert.equal((await bad(as("203.0.113.1"))).status, 429, "visitor A used up their own bucket");
    assert.equal((await bad(as("203.0.113.2"))).status, 401, "visitor B has a bucket of their own");
    // a visitor who writes the header without the relay's proof is only the connection (the loopback), never the address they claim
    assert.equal((await bad({ "x-vyre-visitor": "203.0.113.3", [PROOF_HEADER]: "A".repeat(43) })).status, 401);
    for (let i = 0; i < 9; i++) await bad({ "x-vyre-visitor": `203.0.113.${40 + i}` });
    assert.equal((await bad({})).status, 429, "forged addresses all land in the one loopback bucket");
  } finally {
    await d.stop();
  }
});
