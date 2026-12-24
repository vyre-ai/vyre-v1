// What a paid call costs, through the key helper as a process of its own: what only the helper learns about money has to come back to Vyre over the line between them.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { once } from "node:events";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createEdgeCa } from "../sandbox/src/egress-ca.ts";
import { setKeyUseSink } from "../sandbox/src/egress-ledger.ts";
import { setSpendSink } from "../sandbox/src/egress-meter.ts";
import type { SpendEntry } from "../sandbox/src/egress-meter.ts";
import { clearPending, setSweep } from "../sandbox/src/egress-sweep.ts";
import { openDoor } from "../sandbox/src/key-helper/client.ts";
import type { Door } from "../sandbox/src/key-helper/client.ts";
import { AGENT, GATE, connectVia, secure } from "./fixtures/key-helper-door.ts";

const KEY = "sk_live_helper_0123456789abcdef";
const PAID = "api.apify.com";
let dir = "";
let world: https.Server;
let worldCa = "";
let silent: () => void = () => undefined;

before(async () => {
  const ca = createEdgeCa("The real world");
  worldCa = ca.pem;
  tls.setDefaultCACertificates([...tls.getCACertificates("default"), ca.pem]);
  world = https.createServer({ SNICallback: (_n, cb) => cb(null, ca.contextFor(PAID)) }, (req, res) => {
    req.resume();
    req.on("end", () => {
      const json = { "content-type": "application/json" };
      if (req.url === "/v2/acts/a/runs") return void res.writeHead(201, json).end('{"data":{"id":"run1","status":"RUNNING"}}');
      // the job number is in, and the answer is not over yet
      if (req.url === "/v2/acts/a/open") return void res.writeHead(201, json).write('{"data":{"id":"runOpen","status":"RUNNING"}}');
      // the figure is in, and the answer is not over yet
      if (req.url === "/v2/acts/a/run-sync")
        return void res.writeHead(201, json).write('{"data":{"id":"run2","status":"SUCCEEDED","usageTotalUsd":2}}');
      // taken, and never answered
      silent();
    });
  });
  await new Promise<void>((r) => world.listen(0, "127.0.0.1", r));
  // the helper sends a key only once Vyre has written the use down
  setKeyUseSink(() => undefined);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "keym-"));
});
after(() => {
  world.closeAllConnections();
  world.close();
  setKeyUseSink(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

async function apart<T>(use: (door: Door, again: () => Promise<Door>) => Promise<T>, o: { ttlMs?: number; slowTlsMs?: number } = {}): Promise<T> {
  const at = path.join(dir, "apart.sock");
  const port = String((world.address() as net.AddressInfo).port);
  const child: ChildProcess = spawn(process.execPath, ["test/fixtures/key-helper-child.ts", at, port, GATE], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, WORLD_CA: worldCa, SLOW_TLS: String(o.slowTlsMs ?? 0) },
  });
  try {
    await once(child.stdout!, "data");
    const keys = [{ env: "API_KEY", itemId: "vit_paid", value: KEY, hosts: [PAID], ref: "vault:paid" }];
    const open = (): Promise<Door> => openDoor(at, { address: GATE, client: AGENT, keys, ttlMs: o.ttlMs ?? 30_000 });
    return await use(await open(), open);
  } finally {
    child.kill();
    await once(child, "exit");
  }
}
async function post(door: Door, to: string): Promise<http.ClientRequest> {
  const { socket } = await connectVia(door, `${PAID}:443`);
  const s = await secure(door, socket, PAID);
  const headers = { host: PAID, authorization: `Bearer ${door.env["API_KEY"]}` };
  const req = http.request({ createConnection: () => s, method: "POST", path: to, headers });
  req.on("error", () => undefined);
  req.end();
  return req;
}
async function start(door: Door, to: string): Promise<http.IncomingMessage> {
  const [res] = (await once(await post(door, to), "response")) as [http.IncomingMessage];
  res.on("error", () => undefined);
  return res;
}

/** The job Vyre is asked to watch, once `use` has made the call. */
async function watched(use: (door: Door) => Promise<void>): Promise<{ id: string; ref?: string }> {
  let kept: (p: { id: string; ref?: string }) => void = () => undefined;
  const got = new Promise<{ id: string; ref?: string }>((r) => (kept = r));
  setSweep({
    now: () => 0,
    every: () => ({ cancel: () => undefined }),
    fetchSecret: async () => KEY,
    store: { add: async (p) => kept(p), done: async () => undefined, list: async () => [] },
  });
  try {
    return await apart(async (door) => {
      await use(door);
      return got;
    });
  } finally {
    setSweep(null);
    clearPending();
  }
}
/** What Vyre writes down as spent, once `use` has made the call. */
async function spentBy(use: (door: Door) => Promise<void>): Promise<SpendEntry> {
  let kept: (s: SpendEntry) => void = () => undefined;
  const got = new Promise<SpendEntry>((r) => (kept = r));
  setSpendSink(async (s) => kept(s));
  try {
    return await apart(async (door) => {
      await use(door);
      return got;
    });
  } finally {
    setSpendSink(null);
  }
}

test("a paid job that goes on after the answer is watched by Vyre, not only by the helper", { timeout: 20_000 }, async () => {
  const p = await watched(async (door) => void (await start(door, "/v2/acts/a/runs")).resume());
  assert.deepEqual([p.id, p.ref], ["run1", "vault:paid"]);
  assert.equal(JSON.stringify(p).includes(KEY), false);
});

test("a paid job is watched though its command ended before the answer did", { timeout: 20_000 }, async () => {
  const p = await watched(async (door) => {
    await once(await start(door, "/v2/acts/a/open"), "data");
    door.close();
  });
  assert.deepEqual([p.id, p.ref], ["runOpen", "vault:paid"]);
});

test("what a paid call cost is written down though its command ended before the answer did", { timeout: 20_000 }, async () => {
  const s = await spentBy(async (door) => {
    await once(await start(door, "/v2/acts/a/run-sync"), "data");
    door.close();
  });
  assert.equal(s.costMicros, 2_000_000);
});

test("a command that ends before a paid call is answered leaves a line saying money may have been spent", { timeout: 20_000 }, async () => {
  const taken = new Promise<void>((r) => (silent = r));
  const s = await spentBy(async (door) => {
    await post(door, "/v2/acts/slow/runs");
    await taken;
    door.close();
  });
  assert.deepEqual([s.tool, s.costMicros, s.unknown], [PAID, 0, true]);
});

test("the first call a fresh helper makes reaches the service, however slow its first secure connection is", { timeout: 20_000 }, async () => {
  const status = await apart(async (door) => (await start(door, "/v2/acts/a/runs")).statusCode, { slowTlsMs: 300 });
  assert.equal(status, 201);
});

test("a free request that is cut off leaves no line about money", { timeout: 20_000 }, async () => {
  const seen: SpendEntry[] = [];
  let paid: () => void = () => undefined;
  const got = new Promise<void>((r) => (paid = r));
  setSpendSink(async (s) => {
    seen.push(s);
    if (s.costMicros > 0) paid();
  });
  try {
    await apart(async (door, again) => {
      for (const free of ["/v2/actor-runs/r1/abort", "/v2/datasets/d1/items"]) {
        const taken = new Promise<void>((r) => (silent = r));
        await post(door, free);
        await taken;
      }
      door.close();
      // a paid call on a second door, ended the same way: once it is written down, all the first command had to say is in
      const second = await again();
      await once(await start(second, "/v2/acts/a/run-sync"), "data");
      second.close();
      await got;
    });
  } finally {
    setSpendSink(null);
  }
  assert.deepEqual(seen.filter((s) => s.unknown), []);
});

test("a paid call still unanswered when the door's time runs out leaves a line saying money may have been spent", { timeout: 20_000 }, async () => {
  let kept: (s: SpendEntry) => void = () => undefined;
  const got = new Promise<SpendEntry>((r) => (kept = r));
  setSpendSink(async (s) => kept(s));
  try {
    const s = await apart(
      async (door) => {
        await post(door, "/v2/acts/slow/runs");
        return got;
      },
      { ttlMs: 2_000 },
    );
    assert.deepEqual([s.tool, s.costMicros, s.unknown], [PAID, 0, true]);
  } finally {
    setSpendSink(null);
  }
});
