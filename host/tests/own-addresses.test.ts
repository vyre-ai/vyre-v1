// The links the Space writes follow the address a person came in at, when it is one of the Space's own listed addresses, found by exact match and never copied from the request. A forged Host, an unlisted name
// and a plain-http request all get the first address. What providers and saved clients hold is not read from here.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { matchAddress, reachedAt, runReachedAt } from "../src/daemon/own-addresses.ts";
import { NO_TRUST, parseTrust, setTrust } from "../src/daemon/proxy-trust.ts";
import { seededDirFrom } from "./daemon-boot-rig.ts";

const FIRST = "https://team.example.com";
const SECOND = "https://direct.example.com";
const req = (host: string | undefined, extra: Record<string, string> = {}, peer = "127.0.0.1") =>
  ({ headers: { ...(host !== undefined ? { host } : {}), ...extra }, socket: { remoteAddress: peer } }) as never;

test("a listed address is found by an exact, case-insensitive match on an https link; everything else finds nothing", () => {
  const list = [FIRST, SECOND];
  assert.equal(matchAddress(req("direct.example.com"), list), SECOND);
  assert.equal(matchAddress(req("DIRECT.Example.COM"), list), SECOND);
  assert.equal(matchAddress(req("team.example.com"), list), FIRST);
  for (const bad of [
    "evil.example.com",
    "direct.example.com.evil.com",
    "xdirect.example.com",
    "direct.example.com:8443",
    "direct.example.com/",
    "127.0.0.1",
    "",
    undefined,
  ])
    assert.equal(matchAddress(req(bad as string | undefined), list), null, String(bad));
  assert.equal(
    matchAddress(req("direct.example.com", { "x-forwarded-proto": "http" }), list),
    null,
    "plain http never",
  );
  assert.equal(matchAddress(req("direct.example.com"), []), null);
  // the proxy's own word about the host is not read: only Host is the key, and only against the list
  assert.equal(matchAddress(req("evil.example.com", { "x-forwarded-host": "direct.example.com" }), list), null);
});

test("the address in force is the request's, not a global one", async () => {
  assert.equal(reachedAt(), null);
  const seen: (string | null)[] = [];
  await Promise.all([
    runReachedAt(SECOND, async () => {
      await new Promise((r) => setTimeout(r, 5));
      seen.push(reachedAt());
    }),
    runReachedAt(null, async () => {
      seen.push(reachedAt());
    }),
  ]);
  assert.deepEqual(seen.sort(), [null, SECOND].sort());
  assert.equal(reachedAt(), null);
});

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const seededDir = seededDirFrom(bootCore);

test("a booted Space writes an invite on the address the person is on, and on the first address for everyone else", async () => {
  const dir = seededDir();
  const d = await startDaemon({
    config: loadConfig(
      ["--data-dir", dir, "--port", "0", "--address", "team.example.com"],
      { VYRE_ALSO_ADDRESS: SECOND },
      "1.2.3",
    ),
    platform: fakePlatform({
      os: "linux",
      hostname: "own-addr",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    session: (h) => {
      const a = String(h["authorization"] ?? "");
      if (a === "Bearer tok-owner")
        return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "own-addr" };
      if (a === "Bearer tok-agent")
        return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_noah" };
      return null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  const port = Number(new URL(d.url).port);
  const post = (p: string, body: unknown, headers: Record<string, string>): Promise<{ status: number; body: any }> =>
    new Promise((resolve, reject) => {
      const r = http.request(
        {
          host: "127.0.0.1",
          port,
          path: p,
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer tok-owner", ...headers },
        },
        (res) => {
          let b = "";
          res.on("data", (c) => (b += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b ? JSON.parse(b) : {} }));
        },
      );
      r.on("error", reject);
      r.end(JSON.stringify(body));
    });
  try {
    const role = await post(
      "/v1/access/roles/create",
      { name: "Newcomer own-addr", idempotencyKey: "own-addr-role" },
      {},
    );
    const roleId = role.body.data?.role?.id as string;
    assert.ok(roleId, JSON.stringify(role.body));
    let n = 0;
    const link = async (host: string, extra: Record<string, string> = {}): Promise<string> => {
      const r = await post(
        "/v1/members/invites/create",
        { role: roleId, idempotencyKey: `own-addr-invite-${n++}` },
        { host, ...extra },
      );
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body.data.link as string;
    };
    assert.match(
      await link("direct.example.com"),
      /^https:\/\/direct\.example\.com\/join\/[^#]+#fp=/,
      "a person on the second address gets a second-address link",
    );
    assert.match(
      await link("team.example.com"),
      /^https:\/\/team\.example\.com\/join\/[^#]+#fp=/,
      "a person on the first gets a first-address link",
    );
    assert.match(
      await link("evil.example.com"),
      /^https:\/\/team\.example\.com\//,
      "a forged Host gets the first address",
    );
    assert.match(
      await link("evil.example.com", { "x-forwarded-host": "direct.example.com" }),
      /^https:\/\/team\.example\.com\//,
      "a forwarded host is not read",
    );
    assert.match(
      await link("direct.example.com", { "x-forwarded-proto": "http" }),
      /^https:\/\/team\.example\.com\//,
      "plain http gets the first address",
    );
    // the Space's own record of its address does not change: only what this caller is told
    const where = await post("/v1/spaces/get", {}, { host: "direct.example.com" });
    assert.equal(where.body.data?.space?.address?.host, "direct.example.com");
    const first = await post("/v1/spaces/get", {}, { host: "team.example.com" });
    assert.equal(first.body.data?.space?.address?.host, "team.example.com");
    // the list a signed-in app is given is the Space's own, whatever Host or forwarded header asked
    for (const h of [
      { host: "direct.example.com" },
      { host: "team.example.com" },
      { host: "evil.example.com", "x-forwarded-host": "evil.example.com" },
    ]) {
      const r = await post("/v1/spaces/get", {}, h);
      assert.deepEqual(r.body.data?.space?.addresses, [FIRST, SECOND], JSON.stringify(h));
    }
    // behind no session the list is not given
    const anon = await post("/v1/spaces/get", {}, { host: "direct.example.com", authorization: "" });
    assert.notEqual(anon.status, 200);
    assert.equal(anon.body.data?.space?.addresses, undefined);
    // an agent is not handed the list, whatever it could read of the profile
    const agent = await post("/v1/spaces/get", {}, { host: "direct.example.com", authorization: "Bearer tok-agent" });
    assert.equal(agent.body.data?.space?.addresses, undefined, JSON.stringify(agent.body).slice(0, 200));
  } finally {
    setTrust(NO_TRUST);
    await d.stop();
  }
});

test("a trusted proxy's forwarded https counts: a second-address person behind a tunnel gets second-address links", () => {
  setTrust(parseTrust("172.18.0.1"));
  try {
    assert.equal(
      matchAddress(req("direct.example.com", { "x-forwarded-proto": "https" }, "172.18.0.1"), [FIRST, SECOND]),
      SECOND,
    );
    assert.equal(
      matchAddress(req("direct.example.com", {}, "172.18.0.1"), [FIRST, SECOND]),
      null,
      "a trusted hop that does not say https is not https",
    );
    assert.equal(
      matchAddress(req("direct.example.com", { "x-forwarded-proto": "https" }, "198.51.100.9"), [FIRST, SECOND]),
      null,
      "an untrusted peer's word is not taken",
    );
  } finally {
    setTrust(NO_TRUST);
  }
});
