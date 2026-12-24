// The callers that read a visitor's address on their own before proxy-trust.ts, each proved through its real route on a real HTTP server:
//   - the signer's page (sign-route.ts) took the LEFT-most X-Forwarded-For entry, which a visitor writes: a fix in its own right, with no proxy involved at all;
//   - the carry door (carry-door.ts) limited sign-ins per raw socket address, so behind a proxy every visitor shared one limit;
//   - a hosted site (site-host.ts) was handed the raw socket address as the visitor's, so behind a proxy it saw the proxy.
// Two kinds of peer are used: loopback (this machine; always trusted) and this machine's own network address (a peer that is NOT loopback, trusted only when the test names it).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import { NO_TRUST, parseTrust, setTrust } from "../src/daemon/proxy-trust.ts";
import { createPublicPathRoute } from "../src/routes/public-path.ts";
import { createSignRoute } from "../src/routes/sign-route.ts";
import { signAsset, signShell } from "../src/routes/sign-page.ts";
import { createCarryDoor } from "../src/routes/carry-door.ts";
import { createSiteHostRoute } from "../src/routes/site-host.ts";
import type { HostSite } from "../src/routes/site-host.ts";

const lan = Object.values(os.networkInterfaces())
  .flat()
  .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
const skip = lan ? false : "this machine has no non-loopback IPv4 address; the untrusted-peer cases did not run";
if (!lan && process.env["VYRE_REQUIRE_DOCKER_TESTS"] === "1") throw new Error(skip as string);

const listen = async (h: http.RequestListener): Promise<{ port: number; close(): void }> => {
  const s = http.createServer(h);
  await new Promise<void>((r) => s.listen(0, "0.0.0.0", r));
  return { port: (s.address() as AddressInfo).port, close: () => s.close() };
};
const send = (
  host: string,
  port: number,
  path: string,
  headers: Record<string, string>,
  method = "POST",
  body = "{}",
): Promise<{ status: number }> =>
  new Promise((resolve, reject) => {
    const r = http.request(
      { host, port, path, method, headers: { "content-type": "application/json", ...headers } },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      },
    );
    r.on("error", reject);
    r.end(method === "GET" ? undefined : body);
  });

const TOKEN = "A".repeat(43);

async function signWorld() {
  const seen: { ip: string }[] = [];
  const sign = createSignRoute({
    call: async (_cap, input) => {
      const v = (input as { visitor?: { ip: string } }).visitor;
      if (v) seen.push(v);
      return { session: { state: "ready" } };
    },
    shell: signShell,
    asset: signAsset,
    now: () => Date.now(),
  });
  const route = createPublicPathRoute({ forms: () => null, origin: () => null, sign: () => sign });
  const srv = await listen((req, res) => {
    if (!route.handle(req, res)) {
      res.writeHead(404);
      res.end();
    }
  });
  return { seen, ...srv };
}

test("the signer's page: the visitor's address is the right-most untrusted entry, never the left-most one a visitor writes", async () => {
  const w = await signWorld();
  try {
    const call = (host: string) =>
      send(host, w.port, `/p/sign/${TOKEN}/view`, { "x-forwarded-for": "198.51.100.1, 203.0.113.9" });
    await call("127.0.0.1");
    assert.equal(
      w.seen.at(-1)?.ip,
      "203.0.113.9",
      "loopback proxy: the entry it added (the old code took 198.51.100.1, the visitor's own word)",
    );
  } finally {
    w.close();
  }
});

test(
  "the signer's page: from a peer nobody trusts the header is ignored and the peer is the address",
  { skip },
  async () => {
    const w = await signWorld();
    try {
      await send(lan!, w.port, `/p/sign/${TOKEN}/view`, { "x-forwarded-for": "198.51.100.1" });
      assert.equal(
        w.seen.at(-1)?.ip,
        lan,
        "an untrusted peer picks no address (the old code believed the left-most entry from anyone)",
      );
      setTrust(parseTrust(lan));
      await send(lan!, w.port, `/p/sign/${TOKEN}/view`, { "x-forwarded-for": "198.51.100.1, 203.0.113.9" });
      assert.equal(w.seen.at(-1)?.ip, "203.0.113.9", "the same peer, once the admin trusts it");
    } finally {
      setTrust(NO_TRUST);
      w.close();
    }
  },
);

test("the carry door: ten sign-ins a minute per origin and per caller, not per proxy", { skip }, async () => {
  const door = createCarryDoor({ ownOrigin: () => null, call: async () => null });
  const srv = await listen((req, res) => {
    if (door.handle(req, res)) return;
    res.writeHead(200);
    res.end();
  });
  const origin = "https://northwind.vyre.run";
  const signIn = (client: string) =>
    send(lan!, srv.port, "/v1/identity/sign_in", { origin, "x-forwarded-for": client });
  try {
    // not trusted: the peer is the caller, so a visitor cannot make a bucket of their own by writing a header
    const first: number[] = [];
    for (let i = 0; i < 10; i++) first.push((await signIn(`203.0.113.${i + 1}`)).status);
    assert.ok(
      first.every((s) => s !== 429),
      `ten tries pass: ${first}`,
    );
    assert.equal(
      (await signIn("203.0.113.200")).status,
      429,
      "the eleventh from the same peer is limited whatever header it writes",
    );
  } finally {
    srv.close();
  }
  const door2 = createCarryDoor({ ownOrigin: () => null, call: async () => null });
  const srv2 = await listen((req, res) => {
    if (door2.handle(req, res)) return;
    res.writeHead(200);
    res.end();
  });
  try {
    setTrust(parseTrust(lan));
    const signIn2 = (client: string) =>
      send(lan!, srv2.port, "/v1/identity/sign_in", { origin, "x-forwarded-for": client });
    for (let i = 0; i < 10; i++) await signIn2("203.0.113.1");
    assert.equal((await signIn2("203.0.113.1")).status, 429, "caller A is limited on the eleventh");
    assert.notEqual(
      (await signIn2("203.0.113.2")).status,
      429,
      "caller B, behind the same trusted proxy, has a limit of their own",
    );
  } finally {
    setTrust(NO_TRUST);
    srv2.close();
  }
});

async function siteWorld() {
  const seen: http.IncomingHttpHeaders[] = [];
  const app = http.createServer((q, s) => {
    seen.push(q.headers);
    s.end("ok");
  });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  const site: HostSite = {
    siteId: "sit_1",
    name: "CX",
    access: "public",
    live: true,
    blocked: false,
    owner: "usr_owner",
    passwordHash: "hash",
    target: { container: "c1", port: (app.address() as AddressInfo).port },
  };
  const route = createSiteHostRoute({
    own: (h) => h === "space.test",
    site: (h) => (h === "cx.space.test" ? site : null),
    ticket: async () => null,
    spendLink: async () => null,
    may: () => true,
    checkPassword: async () => false,
    newSession: async () => "x",
    address: async () => "127.0.0.1",
    origin: () => "https://space.test",
  });
  const gw = await listen((q, s) => {
    if (!route.handle(q, s)) {
      s.writeHead(599);
      s.end();
    }
  });
  return { seen, port: gw.port, close: () => (gw.close(), app.close()) };
}

test(
  "a hosted site is told the visitor's address: the caller a trusted proxy vouched for, else the peer",
  { skip },
  async () => {
    const w = await siteWorld();
    const get = (host: string, xff: string) =>
      send(host, w.port, "/", { host: "cx.space.test", "x-forwarded-for": xff }, "GET");
    try {
      await get("127.0.0.1", "203.0.113.9");
      assert.equal(
        w.seen.at(-1)?.["x-forwarded-for"],
        "203.0.113.9",
        "behind a proxy on this machine the site sees the caller, not the proxy",
      );
      await get(lan!, "198.51.100.1");
      assert.match(
        String(w.seen.at(-1)?.["x-forwarded-for"]),
        new RegExp(`${lan!.replace(/\./g, "\\.")}$`),
        "an untrusted peer: the chain ends in the peer itself",
      );
      setTrust(parseTrust(lan));
      await get(lan!, "198.51.100.1, 203.0.113.9");
      assert.equal(
        w.seen.at(-1)?.["x-forwarded-for"],
        "203.0.113.9",
        "a trusted proxy off this machine: the caller it vouched for",
      );
    } finally {
      setTrust(NO_TRUST);
      w.close();
    }
  },
);
