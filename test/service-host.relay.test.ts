// The box's half of the service host (host/src/seams/relay.ts): the relay marks a request as a service host's (s: true, with its host name), and only then does every path of the app, the app's own cookies
// and every method an app uses reach the daemon, with the host name it was asked on; its answer comes back with every cookie it set, as a list. Without the mark nothing of this passes.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { publicHeadOf, servePublic, servicePathOk } from "../host/src/seams/relay.ts";

test("servicePathOk: any path of an app, never one that climbs out of its tree", () => {
  for (const p of [
    "/",
    "/_next/static/chunks/app.js?v=1",
    "/api/login",
    "/a/b/c.png",
    "/x?y=%20z",
    "/very/long/" + "a".repeat(300),
  ])
    assert.equal(servicePathOk(p), true, p);
  for (const p of [
    "",
    "x",
    "//evil.example/x",
    "/a/../b",
    "/a/%2e%2e/b",
    "/a%2Fb",
    "/a%5Cb",
    "/a\\b",
    "/" + "a".repeat(9000),
  ])
    assert.equal(servicePathOk(p), false, p);
});

test("a service request carries the app's cookies and methods in, every Set-Cookie out as a list; without the mark it is the public path again", async (t) => {
  const seen: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: string }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString(),
      });
      res.writeHead(200, {
        "set-cookie": ["sid=1; Path=/; HttpOnly; Secure", "theme=dark; Path=/; Secure"],
        "content-type": "text/plain",
      });
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const ask = (method: string, path: string, extra: Record<string, unknown>, body = ""): Promise<unknown[]> =>
    new Promise((resolve) => {
      const sent: unknown[] = [];
      servePublic(
        (m) => {
          sent.push(m);
          if ((m as { t: string }).t === "p.end" || (m as { t: string }).t === "p.err") resolve(sent);
        },
        {
          id: "r1",
          method,
          path,
          ip: "203.0.113.9",
          headers: { cookie: "__vyre_s=abc; sid=1", "content-type": "application/json", origin: "https://x" },
          ...extra,
        },
        new Uint8Array(Buffer.from(body)),
        port,
      );
    });
  const res = (sent: unknown[]): { status: number; headers: Record<string, string>; cookies?: string[] } =>
    sent.find((m) => (m as { t: string }).t === "p.res") as never;

  const on = res(
    await ask("PUT", "/_next/data/x.json", { s: true, host: "0a1b2c3d4e5f-harbor-s.vyre.run" }, '{"a":1}'),
  );
  assert.equal(on.status, 200);
  assert.deepEqual(on.cookies, ["sid=1; Path=/; HttpOnly; Secure", "theme=dark; Path=/; Secure"]);
  assert.equal(on.headers["set-cookie"], undefined, "the cookies are a list of their own");
  assert.equal(seen[0]!.method, "PUT");
  assert.equal(seen[0]!.url, "/_next/data/x.json");
  assert.equal(seen[0]!.body, '{"a":1}');
  assert.equal(seen[0]!.headers.host, "0a1b2c3d4e5f-harbor-s.vyre.run");
  assert.equal(seen[0]!.headers.cookie, "__vyre_s=abc; sid=1");
  // a bad host name, no host name, a path out of the tree, or a method nobody uses: refused with 400 before the daemon is asked
  const n = seen.length;
  for (const extra of [
    { s: true, host: "evil host" },
    { s: true },
    { s: true, host: "0a1b2c3d4e5f-harbor-s.vyre.run", path: "/a/../b" },
  ]) {
    const path = (extra as { path?: string }).path ?? "/";
    assert.equal(res(await ask("GET", path, extra)).status, 400, JSON.stringify(extra));
  }
  assert.equal(res(await ask("TRACE", "/", { s: true, host: "0a1b2c3d4e5f-harbor-s.vyre.run" })).status, 400);
  assert.equal(seen.length, n, "none of them reached the daemon");
  // no mark: a PUT is not a public method, and a GET carries no Cookie and gets no cookies back
  assert.equal(res(await ask("PUT", "/p/forms/x", {})).status, 400);
  const plain = res(await ask("GET", "/p/forms/x", {}));
  assert.equal(plain.status, 200);
  assert.equal(plain.cookies, undefined);
  assert.equal(seen.at(-1)!.headers.cookie, undefined);
});

test("the box takes the relay's artifact and service marks, with their host name, from the request message (they were dropped on the way in)", () => {
  const base = { t: "p.req", method: "GET", path: "/", ip: "203.0.113.9", headers: { cookie: "a=1" }, more: false };
  assert.deepEqual(publicHeadOf("r1", { ...base, s: true, host: "0a1b2c3d4e5f-harbor-s.vyre.run" }), {
    id: "r1",
    method: "GET",
    path: "/",
    ip: "203.0.113.9",
    headers: { cookie: "a=1" },
    s: true,
    host: "0a1b2c3d4e5f-harbor-s.vyre.run",
  });
  assert.equal(publicHeadOf("r2", { ...base, a: true, host: "harbor-a.vyre.run" }).a, true);
  // a mark without a host name, or a mark that is not exactly true, is nothing
  assert.equal(publicHeadOf("r3", { ...base, s: true }).s, undefined);
  assert.equal(publicHeadOf("r4", { ...base, s: "yes", host: "x.vyre.run" }).s, undefined);
  assert.equal(publicHeadOf("r5", base).host, undefined);
});
