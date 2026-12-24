// The Space's own TURN relay, for the people of a huddle (owner ruling 17 Dec: no third-party STUN or TURN). Two devices that cannot reach each other directly send their audio to this relay, which passes it on;
// the audio is DTLS-SRTP encrypted between the two devices, so the relay sees packets and never sound.
// DECISION: the relay is the `turn-server` package (pure JavaScript, Apache-2.0, one maintainer, so treated as code we do not control), and it runs in a process of its own under Node's permission model: it cannot
// read the Space's files, write any file, start a process or load an addon (host/src/seams/turn-child.ts). It is given only the per-boot secret, the addresses and ports, and answers to the parent. Its optional
// dependencies that would reach the network by themselves (port-mapper, mdns-local, quico) are replaced by an empty package in package.json and never installed.
// DECISION: credentials are the TURN REST form (coturn's `use-auth-secret`): the user name is `<expiry>:<huddle>:<who>` and the password is the HMAC of it under a secret the Space keeps sealed (so a restart does not end a
// call). They are good for 30 minutes and re-issued by huddles.ice. And every request a device makes asks this process whether that person is still in that huddle, so a credential stops the moment its owner leaves.
// DECISION: the relay is not an open proxy. The package refuses every peer that is loopback, private, link-local, carrier-grade, documentation, multicast or reserved, by the bytes of the address; the relay\x27s own
// addresses are let through on purpose, since two relayed devices meet there. It listens on the addresses devices are told to use, never on every address, and on UDP only unless TCP is asked for.
import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { Clock } from "../../../kernel/src/clock/index.ts";

export interface TurnOptions {
  /** The port to listen on, UDP and (if asked) TCP. 0 picks a free one (tests). Default 3478. */
  port?: number;
  /** Listen on exactly this address (an IP) and not on the advertised one. Tests. */
  bind?: string;
  /** The host name or address devices are told to reach the relay at. A name is resolved at start and the relay listens on each address it gives (never on every address). Without one the relay does not start. */
  address?: string | (() => string | null);
  /** Relay ports for the audio; set it to the range a firewall lets through. Default: any free port. */
  portRange?: [number, number];
  /** Seconds a credential lives. Default 30 minutes. */
  ttlSeconds?: number;
  userQuota?: number;
  totalQuota?: number;
  /** The kernel clock (time and timers). Default: the real one. */
  clock?: Clock;
  /** The secret the credentials are made under: the Space keeps it sealed. Without one, a fresh one for this start. */
  secret?: () => Promise<string> | string;
  /**
   * Is this person still in this huddle? Asked at each request a device makes to the relay (an allocation, its refresh every few minutes, a permission), so a credential stops the moment its owner leaves, a guest\x27s link
   * is replaced, or the huddle ends. Without it the credential alone decides (tests).
   */
  allow?: (huddleId: string, who: string) => Promise<boolean> | boolean;
  /** Also listen on TCP, for devices behind a firewall that passes nothing else. Default off: UDP only. */
  tcp?: boolean;
  /** Most connections held open at once, and per address, the largest packet passed, and how long a client with no allocation is kept. */
  maxConnections?: number;
  ipQuota?: number;
  maxDataSize?: number;
  unallocatedTimeoutMs?: number;
  /** How a host name becomes addresses. Default: the system's resolver. Tests. */
  resolve?: (host: string) => Promise<string[]>;
  /** Packets a second one credential may send through the relay, and the burst it may save up (twice that). */
  packetsPerSecond?: number;
}
export interface IceServers {
  servers: Array<{ urls: string[]; username: string; credential: string }>;
  /** Seconds the credential has left. */
  ttl: number;
}
export interface TurnRelay {
  /** Credentials for one person in one huddle; null when the relay cannot run (no address, or it failed to start). */
  credentials(o: { huddleId: string; who: string }): Promise<IceServers | null>;
  stats(): { port: number | null; allocations: number; authFailures: number; listening: string[] };
  /** The counters as the relay has them now. */
  statsNow(): Promise<{ port: number | null; allocations: number; authFailures: number; listening: string[] }>;
  stop(): Promise<void>;
}

/** A free TCP port (asked of the system, then given up: the relay takes it at once). */
function freePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, host, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
}

/** Where the child may read: its own file, the packages it imports, and the package.json files Node reads to know a file is a module. Nothing of the Space\x27s. */
export function relayReadable(): string[] {
  const child = fileURLToPath(new URL("./turn-child.ts", import.meta.url));
  const policy = fileURLToPath(new URL("./turn-policy.ts", import.meta.url));
  // the package's entry is node_modules/turn-server/index.js: its folder, and the node_modules around it (its own dependencies), are what the child may read
  const modules = path.dirname(path.dirname(fileURLToPath(import.meta.resolve("turn-server"))));
  const jsons: string[] = [];
  for (let d = path.dirname(child); ; d = path.dirname(d)) {
    const p = path.join(d, "package.json");
    if (fs.existsSync(p)) jsons.push(p);
    if (path.dirname(d) === d) break;
  }
  return [child, policy, fileURLToPath(new URL("../../../kernel/src/clock/index.ts", import.meta.url)), modules, ...jsons];
}

interface Up {
  child: ChildProcess;
  port: number;
  host: string;
  at: string[];
}

/** What the relay's process is started with: the permission model, reading only what it needs, and nothing else (no writing, no processes, no workers, no addons). */
export function relayExecArgv(read: string[] = relayReadable()): string[] {
  return ["--permission", ...read.map((p) => `--allow-fs-read=${p}`), "--disable-warning=ExperimentalWarning"];
}

export function createTurnRelay(o: TurnOptions = {}): TurnRelay {
  const clock = o.clock ?? realClock;
  const now = (): number => clock.now();
  const ttl = o.ttlSeconds ?? 1800;
  let secret: string | null = null;
  let starting: Promise<Up | null> | null = null;
  let up: Up | null = null;
  let last = { allocations: 0, authFailures: 0 };

  const addressNow = (): string | null => {
    const a = typeof o.address === "function" ? o.address() : (o.address ?? null);
    return a && a.trim() !== "" ? a.trim() : null;
  };

  /** The addresses to listen on and the one handed out to peers. A number is itself; a name is resolved now, and every address it gives is bound, never 0.0.0.0. */
  async function addresses(host: string): Promise<{ listen: string[]; external: string } | null> {
    if (o.bind) return { listen: [o.bind], external: o.bind };
    if (net.isIP(host) !== 0) return { listen: [host], external: host };
    try {
      const found = o.resolve ? await o.resolve(host) : (await dns.lookup(host, { all: true })).map((r) => r.address);
      const v4 = found.filter((a) => net.isIPv4(a));
      const listen = [...new Set(found)];
      return listen.length > 0 ? { listen, external: v4[0] ?? listen[0]! } : null;
    } catch {
      return null;
    }
  }

  async function start(): Promise<Up | null> {
    const host = addressNow();
    if (!host) return null;
    const where = await addresses(host);
    if (!where) return null;
    secret ??= await (o.secret ? o.secret() : crypto.randomBytes(32).toString("base64"));
    const port = o.port === 0 ? await freePort(where.listen.find((a) => net.isIPv4(a)) ?? where.listen[0]!) : (o.port ?? 3478);
    const read = relayReadable();
    const child = fork(fileURLToPath(new URL("./turn-child.ts", import.meta.url)), [], {
      // no file system but its own code, no process, no addon, no worker, and no environment: it is given what it needs in one message
      execArgv: relayExecArgv(read),
      env: {},
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "json",
    });
    return new Promise<Up | null>((resolve) => {
      const done = (v: Up | null): void => {
        timer.cancel();
        resolve(v);
      };
      const timer = clock.setTimer(8000, () => (child.kill("SIGKILL"), done(null)));
      child.on("exit", () => {
        if (up?.child === child) {
          up = null;
          starting = null; // the next huddle starts it again
        }
        done(null);
      });
      child.on("error", () => done(null));
      child.on("message", (m: { t: string; [k: string]: unknown }) => {
        if (m.t === "ready") {
          up = { child, port: Number(m.port), host, at: where.listen };
          done(up);
        } else if (m.t === "failed") {
          child.kill("SIGKILL");
          done(null);
        } else if (m.t === "check") {
          const id = Number(m.id);
          Promise.resolve(o.allow ? o.allow(String(m.huddleId), String(m.who)) : true).then(
            (ok) => child.send({ t: "checked", id, ok }),
            () => child.send({ t: "checked", id, ok: false }),
          );
        } else if (m.t === "stats") {
          last = { allocations: Number(m.allocations), authFailures: Number(m.authFailures) };
        }
      });
      child.send({
        t: "start",
        secret,
        listen: where.listen,
        port,
        tcp: o.tcp === true,
        relayIp: where.listen[0]!,
        externalIp: where.external,
        portRange: o.portRange ?? null,
        // two relayed devices meet at the relay\x27s own addresses, which are often private ones: those, and nothing else, are let through
        allowedPeers: where.listen,
        own: where.listen,
        maxConnections: o.maxConnections ?? 200,
        ipQuota: o.ipQuota ?? 8,
        userQuota: o.userQuota ?? 4,
        totalQuota: o.totalQuota ?? 256,
        maxDataSize: o.maxDataSize ?? 1500,
        unallocatedTimeout: o.unallocatedTimeoutMs ?? 30_000,
        packetsPerSecond: o.packetsPerSecond ?? 200,
        ask: o.allow !== undefined,
      });
    });
  }

  return {
    async credentials({ huddleId, who }) {
      starting ??= start().catch(() => null);
      up ??= await starting;
      if (!up) {
        starting = null; // try again on the next huddle
        return null;
      }
      const expiry = Math.floor(now() / 1000) + ttl;
      const username = `${expiry}:${huddleId}:${who}`;
      const credential = crypto.createHmac("sha1", secret!).update(username).digest("base64");
      const at = `${up.host.includes(":") && !up.host.startsWith("[") ? `[${up.host}]` : up.host}:${up.port}`;
      return { servers: [{ urls: [`turn:${at}?transport=udp`, ...(o.tcp ? [`turn:${at}?transport=tcp`] : [])], username, credential }], ttl };
    },
    stats() {
      return { port: up?.port ?? null, ...last, listening: up?.at ?? [] };
    },
    async statsNow() {
      const u = up;
      if (!u) return { port: null, allocations: 0, authFailures: 0, listening: [] };
      await new Promise<void>((resolve) => {
        const on = (m: { t: string }): void => {
          if (m.t === "stats") {
            u.child.off("message", on);
            resolve();
          }
        };
        u.child.on("message", on);
        u.child.send({ t: "stats" });
        clock.setTimer(1000, resolve);
      });
      return { port: u.port, ...last, listening: u.at };
    },
    async stop() {
      const u = up ?? (await starting?.catch(() => null)) ?? null;
      up = null;
      starting = null;
      if (!u) return;
      await new Promise<void>((resolve) => {
        const t = clock.setTimer(2000, () => (u.child.kill("SIGKILL"), resolve()));
        u.child.once("exit", () => (t.cancel(), resolve()));
        try {
          u.child.send({ t: "stop" });
        } catch {
          u.child.kill("SIGKILL");
        }
      });
    },
  };
}
