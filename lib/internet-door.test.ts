import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { createInternetDoor, DOOR_DOWN, DOOR_LOGIN, DOOR_PRIVATE, parseInternetAddress, privateTarget, type InternetProxy } from "./internet-door.ts";

const listen = (s: net.Server): Promise<number> => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as net.AddressInfo).port)));

/** A stand-in http proxy that answers every page itself, and records what it was asked. */
async function httpProxy(want?: string) {
  const seen: { line: string; auth?: string }[] = [];
  const s = http.createServer((req, res) => {
    seen.push({ line: req.url!, auth: req.headers["proxy-authorization"] as string });
    res.end("through the proxy");
  });
  s.on("connect", (req, sock) => {
    seen.push({ line: `CONNECT ${req.url}`, auth: req.headers["proxy-authorization"] as string });
    if (want && req.headers["proxy-authorization"] !== want) return void sock.end("HTTP/1.1 407 Auth\r\n\r\n");
    sock.write("HTTP/1.1 200 OK\r\n\r\n");
    // a tunnel to port 80 carries a page request: answer it with what arrived, as an echoing page would
    sock.on("data", (d) => (req.url!.endsWith(":80") ? sock.end(`HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nthrough the proxy\n${d}`) : sock.write(`echo:${d}`)));
  });
  return { port: await listen(s), seen, close: () => (s.closeAllConnections(), s.close()) };
}

/** A stand-in socks5 proxy with a login; the tunnel echoes. */
async function socksProxy() {
  const seen: string[] = [];
  const s = net.createServer((sock) => {
    let step = 0;
    sock.on("error", () => {});
    sock.on("data", (d: Buffer) => {
      if (step === 0) return void (step++, sock.write(Buffer.from([5, d[2]!])));
      if (step === 1) {
        seen.push(d.subarray(2, 2 + d[1]!).toString());
        return void (step++, sock.write(Buffer.from([1, 0])));
      }
      if (step === 2) {
        seen.push(`${d.subarray(5, 5 + d[4]!).toString()}:${d.readUInt16BE(5 + d[4]!)}`);
        return void (step++, sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])));
      }
      sock.write(`echo:${d}`);
    });
  });
  return { port: await listen(s), seen, close: () => s.close() };
}

async function doorFor(proxy: InternetProxy | null, extra: Partial<Parameters<typeof createInternetDoor>[0]> = {}) {
  const states: (string | null)[] = [];
  const door = createInternetDoor({ proxy: async () => proxy, allowed: () => true, onState: (p) => states.push(p), timeoutMs: 2000, ...extra });
  return { door, states, port: await listen(door.server) };
}

const connectThrough = (port: number, target: string): Promise<{ status: number; socket: net.Socket; body: string }> =>
  new Promise((ok, no) => {
    const req = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: target });
    req.on("connect", (res, socket, head) => ok({ status: res.statusCode!, socket, body: head.toString() }));
    req.on("error", no);
    req.end();
  });

const get = (port: number, url: string): Promise<{ status: number; body: string }> =>
  new Promise((ok, no) => {
    const req = http.request({ host: "127.0.0.1", port, path: url, agent: false }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => ok({ status: res.statusCode!, body }));
    });
    req.on("error", no);
    req.end();
  });

const once = (s: net.Socket): Promise<string> => new Promise((ok) => s.once("data", (d) => ok(d.toString())));

test("a pasted address is read in the shapes proxy sellers give", () => {
  const p = (t: string) => parseInternetAddress(t) as { proxy: InternetProxy };
  assert.deepEqual(p("gate.example.com:8000").proxy, { scheme: "http", host: "gate.example.com", port: 8000 });
  assert.deepEqual(p("gate.example.com:80:me:p@ss").proxy, { scheme: "http", host: "gate.example.com", port: 80, username: "me", password: "p@ss" });
  assert.deepEqual(p("socks5://me:se%20cret@gate.example.com:1080").proxy, { scheme: "socks5", host: "gate.example.com", port: 1080, username: "me", password: "se cret" });
  for (const bad of ["", "gate.example.com", "https://gate.example.com:1", "127.0.0.1:8000", "localhost:8000", "vyre-host:80", "10.0.0.5:3128", "http://a.com:8000/path"])
    assert.ok("why" in parseInternetAddress(bad), bad);
});

test("private and metadata targets are refused, ordinary names are not", () => {
  for (const h of ["127.0.0.1", "127.1", "169.254.169.254", "10.1.2.3", "172.17.0.1", "192.168.1.1", "::1", "[::ffff:127.0.0.1]", "localhost", "LOCALHOST.", "vyre-host", "metadata.google.internal", "printer.local", "0x7f.0.0.1"])
    assert.equal(privateTarget(h), true, h);
  for (const h of ["example.com", "api.ipify.org", "8.8.8.8"]) assert.equal(privateTarget(h), false, h);
});

test("a tunnel and a plain page both go to the proxy, and the login is in nothing the box gets back", async () => {
  const up = await httpProxy(`Basic ${Buffer.from("me:secret").toString("base64")}`);
  const d = await doorFor({ scheme: "http", host: "proxy.example.com", port: up.port, username: "me", password: "secret" }, { resolve: async () => ["127.0.0.1"] });
  const t = await connectThrough(d.port, "example.com:443");
  assert.equal(t.status, 200);
  t.socket.write("hello");
  assert.equal(await once(t.socket), "echo:hello");
  t.socket.destroy();
  const page = await get(d.port, "http://example.com/ip?x=1");
  assert.equal(page.status, 200);
  assert.match(page.body, /^through the proxy\nGET \/ip\?x=1 HTTP/);
  assert.doesNotMatch(page.body, /authorization|bWU6c2VjcmV0/i);
  assert.deepEqual(up.seen.map((x) => x.line), ["CONNECT example.com:443", "CONNECT example.com:80"]);
  // Node itself does not know TRACK and answers 400
  for (const method of ["TRACE", "TRACK"]) {
    const status = await new Promise((ok) => http.request({ host: "127.0.0.1", port: d.port, method, path: "http://example.com/", agent: false }, (res) => (res.resume(), ok(res.statusCode))).end());
    assert.equal(status, method === "TRACE" ? 405 : 400, method);
  }
  assert.equal(up.seen.length, 2);
  assert.ok(up.seen.every((x) => x.auth?.startsWith("Basic ")));
  assert.ok(d.states.every((s) => s === null));
  await d.door.close();
  up.close();
});

test("socks5: the name goes to the proxy, not looked up here", async () => {
  const up = await socksProxy();
  const d = await doorFor({ scheme: "socks5", host: "127.0.0.1", port: up.port, username: "me", password: "secret" }, { resolve: async () => assert.fail("no lookup") });
  const t = await connectThrough(d.port, "example.com:443");
  assert.equal(t.status, 200);
  t.socket.write("hi");
  assert.equal(await once(t.socket), "echo:hi");
  assert.deepEqual(up.seen, ["me", "example.com:443"]);
  await d.door.close();
  up.close();
});

test("a proxy that is down fails and says so; nothing is reached another way", async () => {
  let direct = 0;
  const target = http.createServer((_q, s) => (direct++, s.end("direct")));
  const targetPort = await listen(target);
  const dead = net.createServer();
  const deadPort = await listen(dead);
  await new Promise((ok) => dead.close(ok));
  for (const scheme of ["http", "socks5"] as const) {
    const d = await doorFor({ scheme, host: "127.0.0.1", port: deadPort });
    const t = await connectThrough(d.port, `example.com:${targetPort}`);
    assert.equal(t.status, 502);
    assert.deepEqual(await get(d.port, "http://example.com/"), { status: 502, body: DOOR_DOWN });
    assert.deepEqual([...new Set(d.states)], [DOOR_DOWN]);
    await d.door.close();
  }
  const none = await doorFor(null);
  assert.deepEqual(await get(none.port, "http://example.com/"), { status: 502, body: DOOR_DOWN });
  await none.door.close();
  assert.equal(direct, 0);
  target.close();
});

test("a wrong login is named, private targets never reach the proxy, and a proxy at a private address is not dialled", async () => {
  const up = await httpProxy("Basic nope");
  const d = await doorFor({ scheme: "http", host: "127.0.0.1", port: up.port });
  const t = await connectThrough(d.port, "example.com:443");
  assert.equal(t.status, 502);
  assert.equal(d.states.at(-1), DOOR_LOGIN);
  const before = up.seen.length;
  assert.equal((await connectThrough(d.port, "169.254.169.254:80")).status, 403);
  assert.deepEqual(await get(d.port, "http://127.0.0.1/"), { status: 403, body: DOOR_PRIVATE });
  assert.equal(up.seen.length, before);
  const inside = createInternetDoor({ proxy: async () => ({ scheme: "http", host: "proxy.example.com", port: up.port }), resolve: async () => ["127.0.0.1"] });
  const port = await listen(inside.server);
  assert.deepEqual(await get(port, "http://example.com/"), { status: 502, body: DOOR_DOWN });
  assert.equal(up.seen.length, before);
  await inside.close();
  await d.door.close();
  up.close();
});

test("bad input closes that one connection and the door goes on", async () => {
  const door = createInternetDoor({ proxy: async () => null });
  const port = await listen(door.server);
  for (const junk of ["\\x00\\x01\\x02\\r\\n\\r\\n", "GET / HTTP/9.9\\r\\n:::\\r\\n\\r\\n", "CONNECT nonsense HTTP/1.1\\r\\n\\r\\n", "GET /no-host HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n"]) {
    const s = net.connect({ host: "127.0.0.1", port });
    s.on("error", () => {});
    s.end(junk);
    await new Promise((ok) => s.on("close", ok).resume());
  }
  const t = await connectThrough(port, "example.com:443");
  assert.equal(t.status, 502);
  t.socket.destroy();
  await door.close();
});
