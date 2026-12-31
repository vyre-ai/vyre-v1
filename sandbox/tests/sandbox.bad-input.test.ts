// No single bad request or bad bytes may end a server process: each test sends the bad input to the real server and then asks it to serve again. An uncaught error fails the test that caused it.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { createEgressProxy } from "../src/index.ts";
import { createEdgeCa } from "../src/egress-ca.ts";
import { PUBLIC, SYSTEM_ROOTS, VALUE, request, rig } from "./edge-helpers.ts";
import { AGENT_PATH } from "../src/wsl/wsl.ts";
import { shortTempRoot } from "../src/sock.ts";

const listen = async (s: net.Server): Promise<number> => {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as net.AddressInfo).port;
};

const get = (port: number, url: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: url, agent: false, timeout: 5000 }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    r.on("timeout", () => r.destroy(new Error("no answer")));
    r.on("error", reject);
    r.end();
  });

for (const status of ["099", "000"])
  test(`plain HTTP: an upstream status of ${status} is answered 502 and the proxy goes on`, async (t) => {
    const up = net.createServer((s) => {
      s.on("error", () => undefined);
      s.once("data", () => s.end(`HTTP/1.1 ${status} x\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`));
    });
    const upPort = await listen(up);
    const proxy = createEgressProxy({
      allow: ["bad.example.com"],
      lookup: PUBLIC,
      connect: async () => net.connect(upPort, "127.0.0.1"),
    });
    t.after(async () => {
      await proxy.close();
      up.close();
    });
    const { port } = await proxy.listen();
    assert.equal(await get(port, "http://bad.example.com/"), 502);
    assert.equal(await get(port, "http://not-listed.example.com/"), 403);
  });

test("a local route that throws drops that request and the proxy goes on", async (t) => {
  const proxy = createEgressProxy({
    allow: [],
    local: () => ({
      host: "local.test",
      handle: () => {
        throw new Error("boom");
      },
    }),
  });
  t.after(() => proxy.close());
  const { port } = await proxy.listen();
  assert.equal(await get(port, "http://local.test/x"), 502);
  assert.equal(await get(port, "http://not-listed.example.com/"), 403);
});

/** A real host that answers every request with these bytes. */
async function rawHost(answer: string): Promise<{ port: number; seen: []; ca: string; close(): void }> {
  const ca = createEdgeCa("The real world");
  tls.setDefaultCACertificates([...SYSTEM_ROOTS, ca.pem]);
  const server = tls.createServer({ SNICallback: (n, cb) => cb(null, ca.contextFor(n)) }, (s) => {
    s.on("error", () => undefined);
    s.once("data", () => s.end(answer));
  });
  return { port: await listen(server), seen: [], ca: ca.pem, close: () => server.close() };
}

async function keyed(t: TestContext, host: string, answer: string): Promise<number[]> {
  const g = await rig([host], await rawHost(answer));
  t.after(() => g.close());
  const ph = g.edge.attach({ itemId: "vit_bad", value: VALUE, hosts: [host] });
  const ask = async (): Promise<number> =>
    (await request(g.port, host, g.edge.ca.pem, { headers: { authorization: `Bearer ${ph}` } })).status;
  const got = [await ask()];
  await new Promise((r) => setTimeout(r, 100)); // standard-ok: nothing may go wrong in this time, so there is nothing to wait for
  got.push(await ask());
  return got;
}

test("a host that holds a key: an upstream status of 099 is answered 502 and the proxy goes on", async (t) => {
  const answer = "HTTP/1.1 099 x\r\ncontent-length: 0\r\nconnection: close\r\n\r\n";
  assert.deepEqual(await keyed(t, "api.example.com", answer), [502, 502]);
});

test("a metered answer whose run status is an object that cannot be made a string does not end the proxy", async (t) => {
  const body = '{"data":{"id":"r1","status":{"toString":1},"usageTotalUsd":0.01}}';
  const answer = `HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`;
  assert.deepEqual(await keyed(t, "api.apify.com", answer), [200, 200]);
});

interface Agent {
  p: ChildProcessWithoutNullStreams;
  dir: string;
  say(line: string): void;
  next(t: string): Promise<Record<string, unknown>>;
}

/** The real WSL agent, run by this Node. */
async function agent(t: TestContext): Promise<Agent> {
  const base = fs.mkdtempSync(path.join(shortTempRoot(), "vb-"));
  const arg = Buffer.from(JSON.stringify({ wall: { allow: [] }, base })).toString("base64");
  const p = spawn(process.execPath, [AGENT_PATH, arg], { stdio: ["pipe", "pipe", "pipe"] });
  const got: Record<string, unknown>[] = [];
  let buf = "";
  let err = "";
  p.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
  p.stdout.setEncoding("utf8").on("data", (d: string) => {
    buf += d;
    const lines = buf.split("\n");
    buf = lines.pop() as string;
    for (const l of lines) got.push(JSON.parse(l) as Record<string, unknown>);
  });
  const next = async (t: string): Promise<Record<string, unknown>> => {
    for (let i = 0; i < 500 && p.exitCode === null; i++) {
      const at = got.findIndex((m) => m["t"] === t);
      if (at >= 0) return got.splice(at, 1)[0] as Record<string, unknown>;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no ${t} from the agent (exit ${p.exitCode}): ${err.slice(0, 600)}`);
  };
  t.after(async () => {
    const gone = p.exitCode === null && p.signalCode === null ? new Promise((r) => p.once("close", r)) : null;
    p.stdin.end();
    await gone;
    fs.rmSync(base, { recursive: true, force: true });
  });
  const ready = await next("ready");
  return {
    p,
    dir: ready["wallDir"] as string,
    say: (l) => void p.stdin.write(`${l}\n`),
    next,
  };
}

/** The agent still opens a session: it is alive and reading. */
async function alive(a: Agent, id: string): Promise<void> {
  a.say(JSON.stringify({ t: "mcp", s: id }));
  assert.equal((await a.next("mcp-ok"))["s"], id);
}

test("the WSL agent: a line that is JSON and not an object is passed over", async (t) => {
  const a = await agent(t);
  for (const line of ["null", "7", '"x"', "[]", "{"]) a.say(line);
  await alive(a, "aaaaaa111111");
});

test("the WSL agent: the same session asked for twice at once does not end it", async (t) => {
  const a = await agent(t);
  const m = JSON.stringify({ t: "mcp", s: "abc123def456" });
  a.say(`${m}\n${m}`);
  await a.next("mcp-ok");
  await new Promise((r) => setTimeout(r, 200)); // standard-ok: nothing may go wrong in this time, so there is nothing to wait for
  assert.ok(fs.existsSync(path.join(a.dir, "mcp-abc123def456.sock")), "the first session keeps its socket");
  await alive(a, "bbbbbb222222");
});

test("the WSL agent: an MCP line that never ends closes that connection, and the agent goes on", async (t) => {
  const a = await agent(t);
  await alive(a, "cccccc333333");
  const c = net.connect(path.join(a.dir, "mcp-cccccc333333.sock"));
  c.on("error", () => undefined);
  const closed = new Promise<boolean>((resolve) => {
    c.once("close", () => resolve(true));
    setTimeout(() => resolve(false), 15_000).unref();
  });
  const piece = "x".repeat(1024 * 1024);
  for (let i = 0; i < 34; i++) c.write(piece);
  assert.equal(await closed, true, "a line past the limit is not collected");
  c.destroy();
  await alive(a, "dddddd444444");
});

test("a client that gives up while its host is still looked up does not keep a place in the proxy", async (t) => {
  const host = http.createServer((_q, res) => res.end("ok"));
  const to = await listen(host);
  t.after(() => host.close());
  const gate = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  const left = Promise.withResolvers<void>();
  let first = true;
  const proxy = createEgressProxy({
    allow: ["gone.example.com", "here.example.com"],
    maxConnections: 1,
    lookup: async () => {
      if (first) {
        first = false;
        asked.resolve();
        await gate.promise;
      }
      return ["203.0.113.10"];
    },
    connect: async () => {
      const s = net.connect(to, "127.0.0.1");
      await new Promise<void>((r) => s.once("connect", () => r()));
      return s;
    },
    onEvent: (e) => {
      if (e.host === "gone.example.com") left.resolve();
    },
  });
  t.after(() => proxy.close());
  const { port } = await proxy.listen();
  const r = http.request({ host: "127.0.0.1", port, path: "http://gone.example.com/", agent: false });
  r.on("error", () => undefined);
  r.end();
  await asked.promise;
  await new Promise<void>((done) => r.once("close", () => done()).destroy());
  await get(port, "http://not-listed.example.com/"); // the proxy has seen the client leave once it answers a later one
  gate.resolve();
  await left.promise;
  assert.equal(await get(port, "http://here.example.com/"), 200);
});
