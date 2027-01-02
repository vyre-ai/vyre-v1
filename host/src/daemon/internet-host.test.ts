import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { createInternetHost } from "./internet-host.ts";

const listen = (s: net.Server): Promise<number> => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as net.AddressInfo).port)));
const freePort = async (): Promise<number> => {
  const s = net.createServer();
  const p = await listen(s);
  await new Promise((ok) => s.close(ok));
  return p;
};
// the status of a CONNECT through the door, or "closed" when the door hangs up on the caller
const through = (port: number): Promise<number | "closed"> =>
  new Promise((ok) => {
    const req = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: "example.com:443", agent: false });
    req.on("connect", (res, sock) => (sock.destroy(), ok(res.statusCode!)));
    req.on("error", () => ok("closed"));
    req.end();
  });

test("the door takes only callers on agent networks, uses the Vault's address only as it was saved, and is closed when no address is set", async () => {
  const proxy = http.createServer();
  proxy.on("connect", (_q, sock) => sock.write("HTTP/1.1 200 OK\r\n\r\n"));
  const at = await listen(proxy);
  const saved = `http://me:secret@proxy.example.com:${at}`;
  let value = saved;
  let on = true;
  let boxes = ["127.0.0.1/32"];
  const port = await freePort();
  const host = createInternetHost({
    db: { all: () => (on ? [{ handle: "#Internet_address", value_sha: createHash("sha256").update(saved).digest("hex") }] : []) },
    secret: async () => value,
    agentSubnets: () => boxes,
    workspaceSubnets: () => ["172.30.0.0/24"],
    applyWorkspaces: async () => {},
    alias: "vyre-host",
    port,
    // the stand-in proxy is on loopback
    allowed: () => true,
    resolve: async () => ["127.0.0.1"],
  });
  await host.start();
  assert.equal(await through(port), 200);
  value = saved.replace("me:secret", "somebody:else");
  assert.equal(await through(port), 502, "a value that differs from the saved one is never used");
  value = saved;
  assert.equal(host.door(), `http://vyre-host:${port}`);
  boxes = ["10.9.0.0/24"];
  assert.equal(await through(port), "closed", "not from an agent's network");
  assert.equal(host.blocks("172.30.0.2", "172.30.0.3"), true);
  assert.equal(host.blocks("172.29.0.2", "172.29.0.3"), false);
  on = false;
  boxes = ["127.0.0.1/32"];
  assert.equal(await through(port), "closed", "no address set");
  assert.equal(host.door(), null);
  await host.close();
  proxy.closeAllConnections();
  proxy.close();
});

test("a terminal on its own network reaches the door and no other way into vyred", async () => {
  let on = true;
  const port = await freePort();
  const host = createInternetHost({
    db: { all: () => (on ? [{ handle: "#Internet_address", value_sha: createHash("sha256").update("http://proxy.example.com:9").digest("hex") }] : []) },
    secret: async () => "http://proxy.example.com:9",
    agentSubnets: () => ["127.0.0.1/32"],
    workspaceSubnets: () => ["127.0.0.1/32"],
    applyWorkspaces: async () => {},
    alias: "vyre-host",
    port,
  });
  await host.start();
  // vyred\x27s main server, closed the way daemon.ts closes it
  const main = http.createServer((_q, res) => res.end("vyre"));
  main.on("connection", (sock) => {
    if (host.blocks(sock.localAddress, sock.remoteAddress)) sock.destroy();
  });
  const other = await listen(main);
  const ask = (): Promise<number | "closed"> =>
    new Promise((ok) => {
      http.get({ host: "127.0.0.1", port: other, agent: false }, (res) => (res.resume(), ok(res.statusCode!))).on("error", () => ok("closed"));
    });
  assert.equal(await ask(), "closed");
  // the door answers it (405 to TRACE is the door speaking), where the main server hung up
  const door = await new Promise<number | "closed">((ok) => {
    http.request({ host: "127.0.0.1", port, method: "TRACE", path: "http://example.com/", agent: false }, (res) => (res.resume(), ok(res.statusCode!))).on("error", () => ok("closed")).end();
  });
  assert.equal(door, 405);
  on = false;
  assert.equal(await ask(), 200, "with no address set nothing changes");
  await host.close();
  main.closeAllConnections();
  main.close();
});

test("saving restarts the running terminals, and what is left outside is asked only while an address is set", async () => {
  let on = true;
  let restarted = 0;
  const host = createInternetHost({
    db: { all: () => (on ? [{ handle: "#Internet_address", value_sha: "x" }] : []) },
    secret: async () => "",
    agentSubnets: () => [],
    workspaceSubnets: () => [],
    applyWorkspaces: async () => void restarted++,
    closeWorkspaces: async () => 3,
    alias: "vyre-host",
  });
  await host.changed();
  assert.equal(restarted, 1);
  assert.equal(await host.enforce!(), 3);
  on = false;
  assert.equal(await host.enforce!(), 0);
  await host.close();
});
