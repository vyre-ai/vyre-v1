// "Services on this server" (rc.48): what an admin may approve, how a request is matched to an approval, and what the guard then lets through. An approved endpoint passes; an unapproved private
// address, a different port or path, and cloud metadata are refused.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  allowsLocal,
  approvedAddressAllowed,
  approvedFor,
  clearLocalServices,
  localServices,
  neverAddress,
  parseLocalService,
  serviceAddress,
  setLocalServices,
} from "../local-services.ts";
import type { LocalService } from "../local-services.ts";
import { checkModelAddress, createGuardedFetch } from "../net-guard.ts";
import { requestPublic } from "../public-fetch.ts";
import type { FetchDeps } from "../public-fetch.ts";

const STUDIO: LocalService = { scheme: "http", host: "host.docker.internal", port: 4460 };
afterEach(() => setLocalServices(null));

const ok = (text: string): LocalService => {
  const p = parseLocalService(text);
  assert.ok("service" in p, `${text}: ${"why" in p ? p.why : ""}`);
  return p.service;
};
const why = (text: string): string => {
  const p = parseLocalService(text);
  assert.ok("why" in p, `${text} should be refused`);
  return p.why;
};

test("an admin approves the names that stand for this computer and private addresses, each with its port", () => {
  assert.deepEqual(ok("http://host.docker.internal:4460"), STUDIO);
  assert.deepEqual(ok("http://host.lima.internal:8080/"), { scheme: "http", host: "host.lima.internal", port: 8080 });
  assert.deepEqual(ok("https://localhost:3443/api/"), {
    scheme: "https",
    host: "localhost",
    port: 3443,
    pathPrefix: "/api",
  });
  assert.deepEqual(ok("http://192.168.1.20:9000"), { scheme: "http", host: "192.168.1.20", port: 9000 });
  assert.deepEqual(
    ok("http://10.0.0.5:80"),
    { scheme: "http", host: "10.0.0.5", port: 80 },
    "a port a URL would drop is kept",
  );
  assert.deepEqual(ok("http://[::1]:7000/x/y"), { scheme: "http", host: "::1", port: 7000, pathPrefix: "/x/y" });
  assert.equal(serviceAddress(ok("http://[::1]:7000/x/y")), "http://[::1]:7000/x/y");
  assert.equal(serviceAddress(STUDIO), "http://host.docker.internal:4460");
});

test("what cannot be approved: no port, a name on the internet, metadata, link-local, a public address, credentials, a query, a path that climbs", () => {
  assert.match(why("http://host.docker.internal"), /port/);
  assert.match(why("http://example.com:4460"), /Only host\.docker\.internal/);
  assert.match(why("http://169.254.169.254:80"), /link-local|never allowed/);
  assert.match(why("http://169.254.169.254:80/latest"), /never allowed/);
  assert.match(why("http://[fd00:ec2::254]:80"), /metadata/);
  assert.match(why("http://[fe80::1]:80"), /link-local/);
  assert.match(why("http://metadata.google.internal:80"), /metadata/);
  assert.match(why("http://0.0.0.0:80"), /unspecified/);
  assert.match(why("http://8.8.8.8:80"), /public address/);
  assert.match(why("http://user:pw@localhost:80"), /username/);
  assert.match(why("http://localhost:80/?a=1"), /question mark/);
  assert.match(why("ftp://localhost:21"), /http or https/);
  assert.match(why("http://localhost:70000"), /not a valid|port|address/i);
  assert.match(why("http://localhost:80/a//b"), /path/);
  assert.equal(
    ok("http://localhost:80/a/%2e%2e/b").pathPrefix,
    "/b",
    "dot segments are resolved before anything is stored",
  );
  assert.match(why("nonsense"), /not an address/);
});

test("a request matches only the approved scheme, host, port and path (a prefix ends at a segment)", () => {
  const api = ok("http://host.docker.internal:4460/api");
  const list = [api];
  assert.ok(approvedFor(list, "http://host.docker.internal:4460/api"));
  assert.ok(approvedFor(list, "http://host.docker.internal:4460/api/mcp"));
  assert.ok(approvedFor(list, "http://HOST.DOCKER.INTERNAL:4460/api/mcp?x=1"), "the name is not case sensitive");
  assert.equal(approvedFor(list, "http://host.docker.internal:4460/apix"), undefined, "/api does not cover /apix");
  assert.equal(
    approvedFor(list, "http://host.docker.internal:4460/"),
    undefined,
    "the rest of the host is not approved",
  );
  assert.equal(
    approvedFor(list, "http://host.docker.internal:4460/api/../admin"),
    undefined,
    "dot segments are resolved first",
  );
  assert.equal(approvedFor(list, "http://host.docker.internal:4461/api"), undefined, "a different port");
  assert.equal(approvedFor(list, "https://host.docker.internal:4460/api"), undefined, "a different scheme");
  assert.equal(approvedFor(list, "http://localhost:4460/api"), undefined, "a different host");
  assert.equal(approvedFor(list, "http://u:p@host.docker.internal:4460/api"), undefined, "credentials in the address");
  assert.equal(approvedFor([], "http://host.docker.internal:4460/api"), undefined, "nothing approved, nothing matches");
  assert.ok(
    approvedFor([ok("http://localhost:80")], "http://localhost/anything"),
    "a scheme's own port is the same port",
  );
});

test("an approved endpoint may connect only to a private or loopback address that is not metadata", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.65.254", "::1", "fd12::1", "::ffff:192.168.5.2"])
    assert.equal(approvedAddressAllowed(ip), true, ip);
  for (const ip of [
    "169.254.169.254",
    "fd00:ec2::254",
    "fe80::1",
    "0.0.0.0",
    "8.8.8.8",
    "100.100.100.200",
    "224.0.0.1",
    "::ffff:169.254.169.254",
  ])
    assert.equal(approvedAddressAllowed(ip), false, ip);
  assert.match(neverAddress("169.254.169.254") ?? "", /link-local/);
  assert.equal(neverAddress("10.0.0.1"), null);
});

test("the installed list is read each time, and a failing read means nothing is approved", () => {
  assert.deepEqual(localServices(), []);
  const mine = (): readonly LocalService[] => [STUDIO];
  setLocalServices(mine);
  assert.deepEqual(localServices(), [STUDIO]);
  clearLocalServices(() => []);
  assert.deepEqual(localServices(), [STUDIO], "another reader's clear leaves this one");
  clearLocalServices(mine);
  assert.deepEqual(localServices(), []);
  setLocalServices(() => {
    throw new Error("table gone");
  });
  assert.deepEqual(localServices(), []);
});

// ---- the guard ----

const dockerHost = async (): Promise<string[]> => ["192.168.65.254"];

test("the MCP guard: an approved endpoint passes; an unapproved private address, another port and metadata are refused", async () => {
  setLocalServices(() => [STUDIO]);
  const pass = await checkModelAddress("http://host.docker.internal:4460/api/mcp", false, dockerHost, true);
  assert.ok("url" in pass, "approved: reached");
  assert.deepEqual("ips" in pass ? pass.ips : [], ["192.168.65.254"]);
  const otherPort = await checkModelAddress("http://host.docker.internal:4461/api/mcp", false, dockerHost, true);
  assert.ok("why" in otherPort, "a different port is refused");
  const otherHost = await checkModelAddress("http://192.168.1.9:4460/", false, async () => ["192.168.1.9"], true);
  assert.ok("why" in otherHost, "an unapproved private address is refused");
  const metadata = await checkModelAddress(
    "http://169.254.169.254:80/latest/meta-data",
    false,
    async () => ["169.254.169.254"],
    true,
  );
  assert.ok("why" in metadata, "metadata is refused");
  const notAsked = await checkModelAddress("http://host.docker.internal:4460/api/mcp", false, dockerHost, false);
  assert.ok("why" in notAsked, "a caller that does not ask for approved services (a local model) never gets them");
});

test("an approved name that comes to resolve to metadata or a public address is refused whole", async () => {
  setLocalServices(() => [STUDIO]);
  for (const ip of ["169.254.169.254", "8.8.8.8"]) {
    const r = await checkModelAddress(
      "http://host.docker.internal:4460/",
      false,
      async () => ["192.168.65.254", ip],
      true,
    );
    assert.ok("why" in r, ip);
  }
});

test("the guarded fetch reaches an approved server and refuses the same machine on another port", async () => {
  const s = http.createServer((_q, res) => res.end("hello from the studio"));
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as AddressInfo).port;
  try {
    const f = createGuardedFetch({ own: false, approved: true, resolve: async () => ["127.0.0.1"] });
    const asked = (p: number) =>
      f(`http://localhost:${p}/api/mcp`, { method: "GET", headers: {}, signal: new AbortController().signal });
    await assert.rejects(asked(port), /not allowed|cannot be/, "nothing approved yet");
    setLocalServices(() => [{ scheme: "http", host: "localhost", port }]);
    const r = await asked(port);
    assert.equal(await r.text(), "hello from the studio");
    await assert.rejects(asked(port + 1), (e: Error) => e.name === "AddressRefused", "another port stays refused");
  } finally {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

// ---- the HTTP step's fetcher ----

function network(seen: string[], ip = "192.168.65.254"): FetchDeps {
  return {
    lookup: async () => [ip],
    fetch: (async () => {
      throw new Error("connect is used");
    }) as typeof fetch,
    connect: async (r) => {
      seen.push(`${r.url.href} -> ${r.addresses.join(",")}`);
      return new Response("studio says hi", { status: 200 });
    },
  };
}

test("the HTTP step reaches an approved endpoint over http; without the approval, with another port or path, or to metadata it does not", async () => {
  const seen: string[] = [];
  const req = (url: string, approvedLocal = true) =>
    requestPublic({ method: "GET", url, approvedLocal }, network(seen));
  const refused = await req("http://host.docker.internal:4460/api/ping");
  assert.equal(refused.ok, false, "http to a private address is refused when nothing is approved");
  setLocalServices(() => [{ ...STUDIO, pathPrefix: "/api" }]);
  const good = await req("http://host.docker.internal:4460/api/ping");
  assert.equal(good.ok && good.text, "studio says hi");
  assert.deepEqual(
    seen,
    ["http://host.docker.internal:4460/api/ping -> 192.168.65.254"],
    "the socket is bound to the checked address",
  );
  assert.equal((await req("http://host.docker.internal:4461/api/ping")).ok, false, "another port");
  assert.equal((await req("http://host.docker.internal:4460/admin")).ok, false, "another path");
  assert.equal(
    (await req("http://host.docker.internal:4460/api/ping", false)).ok,
    false,
    "a reader that does not ask for approved services",
  );
  const meta = await requestPublic(
    { method: "GET", url: "http://host.docker.internal:4460/api/x", approvedLocal: true },
    network(seen, "169.254.169.254"),
  );
  assert.equal(meta.ok, false, "an approved name answering with a metadata address is refused");
  const publicIp = await requestPublic(
    { method: "GET", url: "http://host.docker.internal:4460/api/x", approvedLocal: true },
    network(seen, "8.8.8.8"),
  );
  assert.equal(publicIp.ok, false, "and with a public address");
  assert.equal(seen.length, 1, "only the one good request was sent");
});

test("allowsLocal answers for a host, port and path from the installed list, and a removal applies at once", () => {
  assert.equal(allowsLocal("host.docker.internal", 4460), false, "nothing approved");
  let list: LocalService[] = [STUDIO, { scheme: "https", host: "localhost", port: 3443, pathPrefix: "/api" }];
  setLocalServices(() => list);
  assert.equal(allowsLocal("host.docker.internal", 4460), true);
  assert.equal(
    allowsLocal("HOST.DOCKER.INTERNAL", 4460, "/x/y"),
    true,
    "case and any path under a whole-host approval",
  );
  assert.equal(allowsLocal("host.docker.internal", 4461), false, "another port");
  assert.equal(allowsLocal("localhost", 3443, "/api/mcp"), true);
  assert.equal(allowsLocal("localhost", 3443, "/apix"), false, "a prefix ends at a segment");
  assert.equal(allowsLocal("localhost", 3443, "/api", "http"), false, "another scheme");
  assert.equal(allowsLocal("localhost", 3443, "/api", "https"), true);
  list = [];
  assert.equal(allowsLocal("host.docker.internal", 4460), false, "removed: refused on the next ask");
});
