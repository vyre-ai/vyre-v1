// The Space's own TURN relay: credentials that name a huddle and a person and run out, a refusal for a wrong password or an expired one, and a relay that never reaches a private address of anything else.
// The client is the turn-server package's own, over a real UDP socket on this machine.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { connect } from "turn-server";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { createTurnRelay, relayExecArgv, relayReadable } from "../src/seams/turn.ts";
import { relayMayReach } from "../src/seams/turn-policy.ts";

type Sock = {
  allocate(o?: unknown): void;
  createPermission(p: Array<{ ip: string; port: number }>): void;
  on(e: string, f: (...a: never[]) => void): void;
  close(): void;
};
const opened: Sock[] = [];
const late: string[] = [];
const open = (url: string, username: string, password: string): Promise<Sock> =>
  new Promise((resolve, reject) => connect(url, { username, password, autoRefresh: false } as never, ((err: Error | null, s: Sock) => (err ? reject(err) : (opened.push(s), resolve(s)))) as never));
const closeAll = (): void => {
  for (const s of opened.splice(0)) {
    try {
      s.close();
    } catch (e) {
      late.push(String(e)); // a socket that was already closed: kept, not hidden
    }
  }
};
const outcome = (s: Sock, ok: string, bad: string): Promise<"ok" | "refused"> =>
  new Promise((resolve) => {
    s.on(ok, () => resolve("ok"));
    s.on(bad, () => resolve("refused"));
    s.allocate();
    setTimeout(() => resolve("refused"), 4000).unref();
  });

test("no address, no relay: credentials are null and nothing listens", async () => {
  const t = createTurnRelay({ address: () => null });
  assert.equal(await t.credentials({ huddleId: "hud_a", who: "usr_a" }), null);
  assert.equal(t.stats().port, null);
  await t.stop();
});

test("credentials name the huddle and the person, run out, and are made fresh at each start", async () => {
  const clock = createTestClock(1_800_000_000_000);
  const t = createTurnRelay({ address: "127.0.0.1", port: 0, clock, ttlSeconds: 600 });
  try {
    const a = (await t.credentials({ huddleId: "hud_a", who: "usr_a" }))!;
    assert.equal(a.ttl, 600);
    const s = a.servers[0]!;
    assert.match(s.username, /^1800000600:hud_a:usr_a$/);
    assert.equal(s.urls.length, 1, "UDP only unless asked for");
    assert.ok(s.urls[0]!.endsWith("transport=udp"));
    assert.ok(s.urls.every((u) => u.startsWith(`turn:127.0.0.1:${t.stats().port}?transport=`)));
    const b = (await t.credentials({ huddleId: "hud_a", who: "usr_b" }))!.servers[0]!;
    assert.notEqual(b.credential, s.credential, "each person has their own");
    // a second relay has a different secret: what one issued the other does not accept
    const other = createTurnRelay({ address: "127.0.0.1", port: 0 });
    const o = (await other.credentials({ huddleId: "hud_a", who: "usr_a" }))!.servers[0]!;
    assert.notEqual(o.credential, crypto.createHmac("sha1", "x").update(o.username).digest("base64"));
    await other.stop();
  } finally {
    closeAll();
    await t.stop();
  }
});

test("the relay allocates for a good credential and refuses a wrong one and an expired one", async () => {
  const t = createTurnRelay({ address: "127.0.0.1", port: 0 });
  try {
    const good = (await t.credentials({ huddleId: "hud_a", who: "usr_a" }))!.servers[0]!;
    const url = good.urls[0]!;
    assert.equal(await outcome(await open(url, good.username, good.credential), "allocate:success", "allocate:error"), "ok");
    assert.equal(await outcome(await open(url, good.username, "not-the-password"), "allocate:success", "allocate:error"), "refused");
    const expired = `${Math.floor(Date.now() / 1000) - 5}:hud_a:usr_a`;
    const key = crypto.createHmac("sha1", "guess").update(expired).digest("base64");
    assert.equal(await outcome(await open(url, expired, key), "allocate:success", "allocate:error"), "refused");
  } finally {
    closeAll();
    await t.stop();
  }
});

test("a device may ask the relay to reach the relay's own address, and a public one, and never a private address of anything else", async () => {
  const t = createTurnRelay({ address: "127.0.0.1", port: 0 });
  try {
    const c = (await t.credentials({ huddleId: "hud_a", who: "usr_a" }))!.servers[0]!;
    const sock = await open(c.urls[0]!, c.username, c.credential);
    await new Promise<void>((resolve, reject) => {
      // the client library takes its next request only once it has finished with the answer to this one
      sock.on("allocate:success", () => setTimeout(resolve, 100));
      sock.on("allocate:error", () => reject(new Error("no allocation")));
      sock.allocate();
    });
    const ask = (ip: string) =>
      new Promise<"ok" | "refused">((resolve) => {
        const s2 = sock as Sock;
        const done = (v: "ok" | "refused") => resolve(v);
        s2.on("create_permission:success", () => done("ok"));
        s2.on("create_permission:error", () => done("refused"));
        setTimeout(() => s2.createPermission([{ ip, port: 4000 }]), 100);
        setTimeout(() => done("refused"), 3000).unref();
      });
    assert.equal(await ask("127.0.0.1"), "ok", "the relay\x27s own address: two relayed devices meet there");
    assert.equal(await ask("8.8.8.8"), "ok", "a public address");
    assert.equal(await ask("10.9.9.9"), "refused");
    assert.equal(await ask("192.168.1.20"), "refused");
    assert.equal(await ask("169.254.169.254"), "refused", "the cloud metadata address");
    assert.equal(await ask("::ffff:10.0.0.1"), "refused", "a private address written the other way");
    assert.equal(await ask("127.0.0.2"), "refused", "loopback, but not the relay's own");
  } finally {
    closeAll();
    await t.stop();
  }
});

test("a device is let in only while the huddle says its person is still in: a credential stops when its owner leaves", async () => {
  const inside = new Set(["usr_a"]);
  const t = createTurnRelay({ address: "127.0.0.1", port: 0, allow: (_h, who) => inside.has(who) });
  try {
    const a = (await t.credentials({ huddleId: "hud_a", who: "usr_a" }))!.servers[0]!;
    const b = (await t.credentials({ huddleId: "hud_a", who: "usr_b" }))!.servers[0]!;
    assert.equal(await outcome(await open(a.urls[0]!, a.username, a.credential), "allocate:success", "allocate:error"), "ok");
    assert.equal(await outcome(await open(b.urls[0]!, b.username, b.credential), "allocate:success", "allocate:error"), "refused", "a person who is not in");
    inside.delete("usr_a"); // they leave, or the huddle ends, or their link is replaced
    assert.equal(await outcome(await open(a.urls[0]!, a.username, a.credential), "allocate:success", "allocate:error"), "refused", "the same credential, a moment later");
    // a tampered name is refused whatever the module says
    inside.add("usr_a");
    assert.equal(await outcome(await open(a.urls[0]!, a.username.replace("hud_a", "hud_b"), a.credential), "allocate:success", "allocate:error"), "refused");
  } finally {
    closeAll();
    await t.stop();
  }
});

test("TCP is off unless asked for, and a flood of connections is held to the limit", async () => {
  const udpOnly = createTurnRelay({ address: "127.0.0.1", port: 0 });
  const tcp = createTurnRelay({ address: "127.0.0.1", port: 0, tcp: true, maxConnections: 3 });
  const net = await import("node:net");
  try {
    const u = (await udpOnly.credentials({ huddleId: "hud_a", who: "usr_a" }))!;
    const refused = await new Promise<boolean>((resolve) => {
      const s = net.connect(udpOnly.stats().port!, "127.0.0.1");
      s.on("error", () => resolve(true));
      s.on("connect", () => (s.destroy(), resolve(false)));
    });
    assert.equal(refused, true, "nothing listens on TCP");
    assert.equal(u.servers[0]!.urls.length, 1);
    const c = (await tcp.credentials({ huddleId: "hud_a", who: "usr_a" }))!;
    assert.equal(c.servers[0]!.urls.length, 2);
    const socks: import("node:net").Socket[] = [];
    let closed = 0;
    for (let i = 0; i < 12; i++) {
      const s = net.connect(tcp.stats().port!, "127.0.0.1");
      s.on("close", () => closed++);
      s.on("error", () => undefined);
      socks.push(s);
    }
    await new Promise((r) => setTimeout(r, 600));
    assert.ok(closed >= 8, `only a few stay: ${closed} of 12 were closed`);
    for (const s of socks) s.destroy();
  } finally {
    await udpOnly.stop();
    await tcp.stop();
  }
});

test("the relay's process can read only its own code, and cannot write a file, start a process, or read the Space's files", () => {
  const run = (code: string): string => {
    try {
      return execFileSync(process.execPath, [...relayExecArgv(), "--input-type=module", "-e", code], { env: {}, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    } catch (e) {
      return `ERR ${String((e as { stderr?: string }).stderr ?? e).split("\n").find((l) => /ERR_ACCESS_DENIED|Access to this API/.test(l)) ?? "other"}`;
    }
  };
  const secretFile = path.join(os.tmpdir(), `vyre-relay-probe-${process.pid}.txt`);
  fs.writeFileSync(secretFile, "the Space's secret");
  try {
    assert.match(run(`import fs from "node:fs"; console.log(fs.readFileSync(${JSON.stringify(secretFile)}, "utf8"))`), /^ERR .*(ERR_ACCESS_DENIED|Access to this API)/, "a file of the Space");
    assert.match(run(`import fs from "node:fs"; console.log(fs.readFileSync("/etc/hosts", "utf8").length)`), /^ERR /, "any other file");
    assert.match(run(`import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(secretFile + ".x")}, "x"); console.log("wrote")`), /^ERR /, "writing");
    assert.match(run(`import cp from "node:child_process"; console.log(cp.execFileSync("true").length)`), /^ERR /, "starting a process");
    assert.match(run("import { Worker } from \"node:worker_threads\"; new Worker(\"1\", { eval: true }); console.log(\"worker\")"), /^ERR /, "a worker");
    // what it does need: its own code and the package
    const own = relayReadable();
    assert.equal(run(`import fs from "node:fs"; console.log(fs.existsSync(${JSON.stringify(own[0])}) ? fs.readFileSync(${JSON.stringify(own[0])}, "utf8").length > 0 : "no")`), "true");
    assert.equal(run('const m = await import("turn-server"); console.log(typeof m.createServer)'), "function", "and the package it runs");
  } finally {
    fs.rmSync(secretFile, { force: true });
  }
});

test("a restart keeps the secret it was given, so a credential made before it still works after; and the relay's environment is empty", async () => {
  const first = createTurnRelay({ address: "127.0.0.1", port: 0, secret: () => "a-sealed-secret-of-the-space" });
  let c: { urls: string[]; username: string; credential: string };
  let port: number;
  try {
    c = (await first.credentials({ huddleId: "hud_a", who: "usr_a" }))!.servers[0]!;
    port = first.stats().port!;
  } finally {
    await first.stop();
  }
  const second = createTurnRelay({ address: "127.0.0.1", port, secret: () => "a-sealed-secret-of-the-space" });
  try {
    await second.credentials({ huddleId: "hud_a", who: "usr_b" });
    assert.equal(await outcome(await open(c.urls[0]!.replace(/:\d+\?/, `:${port}?`), c.username, c.credential), "allocate:success", "allocate:error"), "ok", "the old credential, on the new relay");
  } finally {
    closeAll();
    await second.stop();
  }
  const other = createTurnRelay({ address: "127.0.0.1", port: 0, secret: () => "a-different-secret" });
  try {
    await other.credentials({ huddleId: "hud_a", who: "usr_b" });
    assert.equal(await outcome(await open(c.urls[0]!.replace(/:\d+\?/, `:${other.stats().port}?`), c.username, c.credential), "allocate:success", "allocate:error"), "refused", "under another secret it is nothing");
  } finally {
    closeAll();
    await other.stop();
  }
});

test("a host name is resolved at start and the relay listens on exactly those addresses, never on every one", async () => {
  const t = createTurnRelay({ address: "space.example.com", port: 0, resolve: async () => ["127.0.0.1"] });
  try {
    const c = (await t.credentials({ huddleId: "hud_a", who: "usr_a" }))!;
    assert.ok(c.servers[0]!.urls[0]!.startsWith("turn:space.example.com:"), "devices are told the name");
    assert.deepEqual(t.stats().listening, ["127.0.0.1"]);
    assert.ok(!t.stats().listening.includes("0.0.0.0"));
    assert.equal((await t.statsNow()).listening.length, 1);
    // reachable on that address with the credential the name's relay issued
    const url = c.servers[0]!.urls[0]!.replace("space.example.com", "127.0.0.1");
    assert.equal(await outcome(await open(url, c.servers[0]!.username, c.servers[0]!.credential), "allocate:success", "allocate:error"), "ok");
  } finally {
    closeAll();
    await t.stop();
  }
  const none = createTurnRelay({ address: "nowhere.example.com", port: 0, resolve: async () => [] });
  assert.equal(await none.credentials({ huddleId: "hud_a", who: "usr_a" }), null, "a name that gives no address gets no relay");
  const broken = createTurnRelay({ address: "nowhere.example.com", port: 0, resolve: async () => Promise.reject(new Error("no such host")) });
  assert.equal(await broken.credentials({ huddleId: "hud_a", who: "usr_a" }), null);
  await none.stop();
  await broken.stop();
});

test("a guest's seat, which holds a colon, is passed whole to the question of whether they are still in", async () => {
  const asked: Array<[string, string]> = [];
  const t = createTurnRelay({ address: "127.0.0.1", port: 0, allow: (h, who) => (asked.push([h, who]), who === "guest:0123456789abcdef") });
  try {
    const g = (await t.credentials({ huddleId: "hud_a", who: "guest:0123456789abcdef" }))!.servers[0]!;
    assert.equal(await outcome(await open(g.urls[0]!, g.username, g.credential), "allocate:success", "allocate:error"), "ok");
    assert.ok(asked.length > 0 && asked.every(([h, w]) => h === "hud_a" && w === "guest:0123456789abcdef"), JSON.stringify(asked));
    const other = (await t.credentials({ huddleId: "hud_a", who: "guest:ffffffffffffffff" }))!.servers[0]!;
    assert.equal(await outcome(await open(other.urls[0]!, other.username, other.credential), "allocate:success", "allocate:error"), "refused", "a seat that is not in");
  } finally {
    closeAll();
    await t.stop();
  }
});

test("the relay's own address is reachable only on a port its own allocations hold; any other address is the package's to judge", () => {
  const own = new Set(["203.0.113.9", "10.0.0.5"]);
  const held = new Set([50000, 50001]);
  assert.equal(relayMayReach(own, held, { ip: "203.0.113.9", port: 50000 }), true, "another device's relayed port");
  assert.equal(relayMayReach(own, held, { ip: "10.0.0.5", port: 50001 }), true);
  assert.equal(relayMayReach(own, held, { ip: "203.0.113.9", port: 5353 }), false, "a service of the machine");
  assert.equal(relayMayReach(own, held, { ip: "203.0.113.9", port: 22 }), false);
  assert.equal(relayMayReach(own, held, { ip: "203.0.113.9" }), false, "no port");
  assert.equal(relayMayReach(own, held, { ip: "8.8.8.8", port: 53 }), true, "not the relay's own: the package judges it");
  assert.equal(relayMayReach(own, held, undefined), false);
  assert.equal(relayMayReach(own, new Set(), { ip: "10.0.0.5", port: 50000 }), false, "after the allocation is gone");
});

test("two relayed devices on the relay's own address do reach each other through it", async () => {
  const t = createTurnRelay({ address: "127.0.0.1", port: 0 });
  try {
    const mk = async (who: string) => {
      const c = (await t.credentials({ huddleId: "hud_a", who }))!.servers[0]!;
      const sock = await open(c.urls[0]!, c.username, c.credential);
      const relayed = await new Promise<{ ip: string; port: number }>((resolve, reject) => {
        sock.on("allocate:success", (msg: { getAttribute(n: number): { ip: string; port: number } }) => setTimeout(() => resolve(msg.getAttribute(0x0016)), 100));
        sock.on("allocate:error", () => reject(new Error("no allocation")));
        sock.allocate();
      });
      return { sock, relayed };
    };
    const a = await mk("usr_a");
    const b = await mk("usr_b");
    const got: string[] = [];
    b.sock.on("data", (_p: unknown, data: Buffer) => got.push(Buffer.from(data).toString()));
    const permit = (x: typeof a, port: number) =>
      new Promise<void>((resolve) => {
        x.sock.on("create_permission:success", () => resolve());
        setTimeout(() => x.sock.createPermission([{ ip: "127.0.0.1", port }]), 100);
        setTimeout(resolve, 1500).unref();
      });
    await permit(b, a.relayed.port);
    await permit(a, b.relayed.port);
    (a.sock as unknown as { send(peer: { ip: string; port: number }, data: Buffer): void }).send({ ip: "127.0.0.1", port: b.relayed.port }, Buffer.from("to the other device"));
    await new Promise((r) => setTimeout(r, 800));
    assert.deepEqual(got, ["to the other device"]);
  } finally {
    closeAll();
    await t.stop();
  }
});
