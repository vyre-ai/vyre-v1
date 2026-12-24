// The key helper (sandbox/src/key-helper): one test per protection, each through the socket Vyre uses and a command's own way out (CONNECT, TLS, a request). The real host is a TLS server of its own.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { once } from "node:events";
import { createEdgeCa } from "../sandbox/src/egress-ca.ts";
import { setKeyUseSink } from "../sandbox/src/egress-ledger.ts";
import type { KeyUseEntry } from "../sandbox/src/egress-ledger.ts";
import { createEdgeProvider } from "../modules/terminal/edge.ts";
import { HelperDown, openDoor } from "../sandbox/src/key-helper/client.ts";
import type { Door } from "../sandbox/src/key-helper/client.ts";
import type { DoorRequest } from "../sandbox/src/key-helper/protocol.ts";
import { createKeyHelper } from "../sandbox/src/key-helper/server.ts";
import { AGENT, GATE, connectVia, secure } from "./fixtures/key-helper-door.ts";
import type { KeyHelper } from "../sandbox/src/key-helper/server.ts";

const KEY = "sk_live_helper_0123456789abcdef";
const HOST = "api.example.net";
const card = (address: string, prefix: number): os.NetworkInterfaceInfo => ({
  address,
  netmask: "",
  family: "IPv4",
  mac: "",
  internal: false,
  cidr: `${address}/${prefix}`,
});
// the agent's network, another agent's network and the server's own card
const cards = { "br-0a": [card(GATE, 8)], "br-0b": [card("10.9.0.1", 16)], eth0: [card("192.168.7.2", 24), card("127.0.1.1", 24)] };

// what Linux itself calls local: it also names the card of a network where nobody is running, which the card list leaves out
const fib = `Local:
  +-- 172.20.0.0/16 2 0 2
     |-- 172.20.0.0
        /16 link BROADCAST
     |-- 172.20.0.1
        /32 host LOCAL
     |-- 172.30.0.9
        /32 link UNICAST
`;
const inet6 = "fd000020000000000000000000000001 0c 40 00 80 br-0c\n";

type Seen = { url: string; headers: http.IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
const uses: KeyUseEntry[] = [];
let recording = true;
let dir = "";
let sock = "";
let helper: KeyHelper;
let world: https.Server;
let resolve: (host: string) => string[] = () => ["203.0.113.10"];
const reached: string[] = [];

before(async () => {
  const ca = createEdgeCa("The real world");
  tls.setDefaultCACertificates([...tls.getCACertificates("default"), ca.pem]);
  world = https.createServer({ SNICallback: (n, cb) => cb(null, ca.contextFor(n)) }, (req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url ?? "", headers: req.headers, body });
      if (req.url === "/echo") return void res.end(`you sent ${req.headers["authorization"]}`);
      if (req.url === "/moved") return void res.writeHead(302, { location: "https://evil.example.net/" }).end();
      res.end("ok");
    });
  });
  await new Promise<void>((r) => world.listen(0, "127.0.0.1", r));
  const port = (world.address() as net.AddressInfo).port;
  setKeyUseSink((e) => {
    if (!recording) throw new Error("the ledger is down");
    uses.push(e);
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "keyh-"));
  sock = path.join(dir, "h.sock");
  helper = createKeyHelper({
    listen: sock,
    interfaces: () => cards,
    kernel: () => ({ fib, inet6 }),
    lookup: async (h) => resolve(h),
    connect: async (_h, _p, ip) => {
      reached.push(ip);
      return net.connect(port, "127.0.0.1");
    },
  });
  await helper.listening;
});
after(async () => {
  await helper.close();
  world.close();
  setKeyUseSink(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

const request = (over: Partial<DoorRequest> = {}): DoorRequest => ({
  address: GATE,
  client: AGENT,
  keys: [{ env: "API_KEY", itemId: "vit_helper", value: KEY, hosts: [HOST] }],
  ttlMs: 30_000,
  ...over,
});
const open = (over: Partial<DoorRequest> = {}): Promise<Door> => openDoor(sock, request(over));

async function call(
  door: Door,
  o: { path?: string; method?: string; headers?: Record<string, string>; body?: string; sni?: string } = {},
): Promise<{ status: number; text: string; headers: http.IncomingHttpHeaders }> {
  const { socket } = await connectVia(door, `${HOST}:443`);
  const s = await secure(door, socket, o.sni ?? HOST);
  const req = http.request({
    createConnection: () => s,
    method: o.method ?? "GET",
    path: o.path ?? "/v1/things",
    headers: { host: HOST, connection: "close", ...o.headers },
  });
  req.end(o.body);
  const [res] = (await once(req, "response")) as [http.IncomingMessage];
  let text = "";
  for await (const c of res) text += c;
  s.destroy();
  return { status: res.statusCode ?? 0, text, headers: res.headers };
}
const last = (): Seen => seen[seen.length - 1] as Seen;
const bearer = (door: Door): Record<string, string> => ({ authorization: `Bearer ${door.env["API_KEY"]}` });
const refusedConnection = async (port: number): Promise<boolean> =>
  new Promise((r) => {
    const s = net.connect({ host: GATE, port, localAddress: AGENT });
    s.once("connect", () => {
      s.destroy();
      r(false);
    });
    s.once("error", () => r(true));
  });

test("the command holds a stand-in, the host gets the key in the login header, and the use is written down", async () => {
  const door = await open();
  assert.match(door.env["API_KEY"] ?? "", /^vyre_ph_[0-9a-f]{32}$/);
  assert.equal(JSON.stringify([door.env, door.ca]).includes(KEY), false);
  uses.length = 0;
  assert.equal((await call(door, { headers: bearer(door) })).status, 200);
  assert.equal(last().headers["authorization"], `Bearer ${KEY}`);
  assert.deepEqual(uses.map((u) => [u.itemId, u.host, u.action]), [["vit_helper", HOST, "filled"]]);
  door.close();
});

test("the key goes into a login header only: not another header, not the address, not the body", async () => {
  const door = await open();
  const p = door.env["API_KEY"] as string;
  await call(door, { method: "POST", path: `/v1/things?token=${p}`, headers: { "x-note": p, "content-type": "application/json" }, body: JSON.stringify({ note: p }) });
  const got = last();
  assert.equal(JSON.stringify(got).includes(KEY), false);
  assert.equal(got.headers["x-note"], p);
  assert.equal(got.url, `/v1/things?token=${p}`);
  door.close();
});

test("the other headers services read a key from are filled too", async () => {
  const door = await open();
  const names = ["x-goog-api-key", "xi-api-key", "x-shopify-access-token", "apikey", "x-access-token", "x-token", "dd-api-key", "x-figma-token", "circle-token"];
  await call(door, { headers: Object.fromEntries(names.map((n) => [n, door.env["API_KEY"] as string])) });
  assert.deepEqual(names.filter((n) => last().headers[n] !== KEY), []);
  door.close();
});

test("a request cannot hide a second one in the body of a read", async () => {
  const door = await open();
  const hidden = `DELETE /v1/things HTTP/1.1\r\nhost: ${HOST}\r\n\r\n`;
  for (const headers of [bearer(door), {}] as Record<string, string>[]) {
    const before_ = seen.length;
    await call(door, { headers: { ...headers, "transfer-encoding": "chunked" }, body: hidden });
    assert.equal(seen.length, before_ + 1);
    // it arrived as the body of the one request, so nothing is left over to be read as another
    assert.equal(last().body, hidden);
  }
  door.close();
});

test("an answer that shows the key is not handed to the command", async () => {
  const door = await open();
  // the answer is cut off or replaced: either way no byte of the key arrives
  const got = await call(door, { path: "/echo", headers: bearer(door) }).then(
    (r) => `${r.status} ${r.text}`,
    (e: Error) => e.message,
  );
  assert.equal(got.includes(KEY), false);
  assert.equal(got.startsWith("200"), false);
  assert.equal(last().headers["authorization"], `Bearer ${KEY}`);
  door.close();
});

test("a redirect is handed back and not followed with the key", async () => {
  const door = await open();
  const before_ = seen.length;
  const r = await call(door, { path: "/moved", headers: bearer(door) });
  assert.equal(r.status, 302);
  assert.equal(seen.length, before_ + 1);
  door.close();
});

test("a use that cannot be written down sends nothing", async () => {
  const door = await open();
  const before_ = seen.length;
  recording = false;
  try {
    assert.equal((await call(door, { headers: bearer(door) })).status, 503);
    assert.equal(seen.length, before_);
  } finally {
    recording = true;
  }
  door.close();
});

test("a door serves the one container it was made for", async () => {
  const door = await open();
  await assert.rejects(connectVia(door, `${HOST}:443`, "127.0.0.3"));
  door.close();
});

test("a stand-in copied to another door is worth nothing there", async () => {
  const mine = await open();
  const theirs = await open({ keys: [{ env: "OTHER", itemId: "vit_other", value: "another_key_0123456789", hosts: [HOST] }] });
  await call(theirs, { headers: bearer(mine) });
  assert.equal(last().headers["authorization"], `Bearer ${mine.env["API_KEY"]}`);
  mine.close();
  theirs.close();
});

test("when the command ends the door is gone, and what was open through it is cut", async () => {
  const door = await open();
  const { socket } = await connectVia(door, `${HOST}:443`);
  const s = await secure(door, socket);
  // cut with a reset or with an end: either is cut
  const cut = new Promise((r) => s.once("close", r));
  door.close();
  await cut;
  assert.equal(await refusedConnection(door.port), true);
});

test("a command that never ends does not keep its door", async () => {
  const door = await open({ ttlMs: 200 });
  const { socket } = await connectVia(door, `${HOST}:443`);
  const s = await secure(door, socket);
  await once(s, "close");
  assert.equal(await refusedConnection(door.port), true);
});

test("a door is opened only on an agent network, for a caller on that network", async () => {
  for (const over of [
    { address: "0.0.0.0" },
    // the server's own card, though a door could be made to listen there
    { address: "127.0.1.1", client: "127.0.1.2" },
    { client: "10.9.0.5" },
    { client: GATE },
  ])
    await assert.rejects(open(over), HelperDown);
});

test("through the door nothing of this server or another agent's network is reached", async () => {
  const door = await open();
  for (const target of [`${GATE}:8420`, "192.168.7.2:443", "10.9.0.5:80", "169.254.169.254:80", "[::1]:80"])
    assert.equal((await connectVia(door, target)).status, 403, target);
  door.close();
});

test("a network where nobody is running is refused too", async () => {
  const door = await open();
  for (const target of ["172.20.0.1:22", "[::ffff:172.20.0.1]:8420", "[fd00:20::1]:80"])
    assert.equal((await connectVia(door, target)).status, 403, target);
  // and an address the kernel does not call this server is still on the local network
  assert.equal((await connectVia(door, "172.30.0.9:443")).status, 200);
  door.close();
});

test("a name that turns to point at this server after the check does not take the key there", async () => {
  const door = await open();
  const { socket } = await connectVia(door, `${HOST}:443`);
  resolve = () => ["127.0.0.1"];
  try {
    reached.length = 0;
    const s = await secure(door, socket);
    const req = http.request({ createConnection: () => s, path: "/", headers: { host: HOST, ...bearer(door) } });
    req.end();
    const [res] = (await once(req, "response")) as [http.IncomingMessage];
    res.resume();
    assert.deepEqual(reached, ["203.0.113.10"]);
    assert.equal((await connectVia(door, `${HOST}:443`)).status, 403);
    s.destroy();
  } finally {
    resolve = () => ["203.0.113.10"];
    door.close();
  }
});

test("the name asked to connect to, the name in TLS and the name in the request must agree", async () => {
  const door = await open();
  const before_ = seen.length;
  assert.equal((await call(door, { headers: { ...bearer(door), host: "evil.example.net" } })).status, 421);
  const other = await open({ keys: [{ env: "API_KEY", itemId: "vit_helper", value: KEY, hosts: [HOST, "two.example.net"] }] });
  assert.equal((await call(other, { headers: bearer(other), sni: "two.example.net" })).status, 421);
  assert.equal(seen.length, before_);
  door.close();
  other.close();
});

test("a helper that is not there stops the command, and what it says holds no key", async () => {
  await assert.rejects(openDoor(path.join(dir, "nobody.sock"), request()), (e: Error) => {
    assert.ok(e instanceof HelperDown);
    assert.equal(e.message.includes(KEY), false);
    return true;
  });
  await assert.rejects(open({ keys: [{ env: "API_KEY", itemId: "v", value: KEY, hosts: ["*.example.net"] }] }), (e: Error) => !e.message.includes(KEY));
});

test("the terminal's keys go to the helper: the command gets stand-ins and its way out, never the key", async () => {
  const edge = (helperSocket: string) =>
    createEdgeProvider({ address: async () => GATE, client: async () => AGENT, networks: async () => [], helper: helperSocket });
  const run = await edge(sock).open([{ env: "API_KEY", itemId: "vit_helper", value: KEY, hosts: [HOST] }], undefined, { ttlMs: 30_000 });
  const port = Number(new URL(run.env["HTTPS_PROXY"]!).port);
  assert.equal(JSON.stringify([run.env, run.setup]).includes(KEY), false);
  assert.ok(run.env["API_KEY"] && run.setup.includes("BEGIN CERTIFICATE"));
  assert.equal(await refusedConnection(port), false);
  // an open way through the door is cut when the command's keys are closed, so its end is waited for rather than guessed
  const req = http.request({ host: GATE, port, method: "CONNECT", path: `${HOST}:443`, localAddress: AGENT });
  req.end();
  const [, socket] = (await once(req, "connect")) as [http.IncomingMessage, net.Socket];
  socket.on("error", () => undefined);
  const cut = once(socket, "close");
  await run.close();
  await cut;
  assert.equal(await refusedConnection(port), true);
  // a helper that is gone: the server still holds keys (it never falls back to giving the agent the key), and the command does not run
  const gone = edge(path.join(dir, "nobody.sock"));
  assert.equal(await gone.available(), true);
  await assert.rejects(gone.open([{ env: "API_KEY", itemId: "v", value: KEY, hosts: [HOST] }]), HelperDown);
});

test("a helper that restarts forgets every door", async () => {
  const s2 = path.join(dir, "two.sock");
  const two = createKeyHelper({ listen: s2, interfaces: () => cards });
  await two.listening;
  const door = await openDoor(s2, request());
  await two.close();
  assert.equal(await refusedConnection(door.port), true);
});
