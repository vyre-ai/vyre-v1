// The Space's TURN relay, as its own process (host/src/seams/turn.ts starts it). It runs under Node's permission model with no way to read the Space's files, write any file, start a process or load a native
// addon: all it has is its parent's channel, the network, and the package's own code. The parent sends it one message (the per-boot secret, the addresses and ports, the limits) and answers its questions
// (is this person still in this huddle?); it sends back when it is listening and, on asking, its counters. Nothing else comes in or goes out of it, and it holds no Space secret but the one the parent gave.
import crypto from "node:crypto";
import { createServer } from "turn-server";
import { realClock } from "../../../kernel/src/clock/index.ts";
import { relayMayReach } from "./turn-policy.ts";

interface Start {
  t: "start";
  secret: string;
  /** the addresses to listen on (UDP, and TCP when tcp is set), and the port */
  listen: string[];
  port: number;
  tcp: boolean;
  relayIp: string;
  externalIp: string | null;
  portRange: [number, number] | null;
  allowedPeers: string[];
  /** the addresses this relay itself listens on: a device may reach them only on a port a relay allocation holds */
  own: string[];
  maxConnections: number;
  ipQuota: number;
  userQuota: number;
  totalQuota: number;
  maxDataSize: number;
  unallocatedTimeout: number;
  packetsPerSecond: number;
  /** ask the parent about each request (false: the credential alone decides, as for a test) */
  ask: boolean;
}
type ToParent =
  | { t: "ready"; port: number }
  | { t: "failed"; why: string }
  | { t: "check"; id: number; username: string; huddleId: string; who: string }
  | { t: "stats"; allocations: number; authFailures: number };

const send = (m: ToParent): void => void process.send?.(m);
let server: ReturnType<typeof createServer> | null = null;
const waiting = new Map<number, (ok: boolean) => void>();
let n = 0;

process.on("message", (m: Start | { t: "checked"; id: number; ok: boolean } | { t: "stats" } | { t: "stop" }) => {
  if (m.t === "checked") return void waiting.get(m.id)?.(m.ok);
  if (m.t === "stats") {
    const s = (server?.getStats() ?? {}) as { allocations?: number; authFailures?: number };
    return send({ t: "stats", allocations: Number(s.allocations ?? 0), authFailures: Number(s.authFailures ?? 0) });
  }
  if (m.t === "stop") {
    if (!server) process.exit(0);
    server!.stop(() => process.exit(0));
    realClock.setTimer(1500, () => process.exit(0));
    return;
  }
  if (m.t !== "start" || server) return;
  const cfg = m;
  try {
    server = createServer({
      auth: { mechanism: "long-term", realm: "vyre" },
      relay: { ip: cfg.relayIp, ...(cfg.externalIp ? { externalIp: cfg.externalIp } : {}), ...(cfg.portRange ? { portRange: cfg.portRange } : {}) },
      maxConnections: cfg.maxConnections,
      ipQuota: cfg.ipQuota,
      maxDataSize: cfg.maxDataSize,
      unallocatedTimeout: cfg.unallocatedTimeout,
      userQuota: cfg.userQuota,
      totalQuota: cfg.totalQuota,
      maxPermissionsPerAllocation: 8,
      maxChannelsPerAllocation: 8,
      idleTimeout: 300_000,
      ...(cfg.allowedPeers.length > 0 ? { allowedPeers: cfg.allowedPeers } : {}),
    } as never);
    // each request a device makes is asked of the parent first: it knows whether the huddle is live and the person is still in
    server.on("authenticate", ((username: string, _realm: string | null, cb: (pw: string | null) => void) => {
      // <expiry>:<huddle>:<who>, and who may hold colons itself (a guest's seat is guest:<hex>): everything after the huddle is who
      const [expiry, huddleId, ...rest] = username.split(":");
      const who = rest.join(":");
      if (!expiry || !huddleId || !who || Number(expiry) < Math.floor(realClock.now() / 1000)) return cb(null);
      const password = crypto.createHmac("sha1", cfg.secret).update(username).digest("base64");
      if (!cfg.ask) return cb(password);
      const id = ++n;
      const timer = realClock.setTimer(4000, () => (waiting.delete(id), cb(null)));
      waiting.set(id, (ok) => {
        timer.cancel();
        waiting.delete(id);
        cb(ok ? password : null);
      });
      send({ t: "check", id, username, huddleId, who });
    }) as never);
    // one credential may not send without limit through the relay to any public address: a bucket per user name, in memory, on the hot path
    // the relay's own address is let through the package's peer policy so two relayed devices can meet there; but only on the ports its own allocations hold, never a service of the host
    const held = new Set<number>();
    const own = new Set(cfg.own);
    server.on("allocate" as never, ((_s: unknown, a: { relayAddress?: { port?: number } }) => void (a?.relayAddress?.port !== undefined && held.add(a.relayAddress.port))) as never);
    server.on("allocate:expired" as never, ((_s: unknown, a: { relayAddress?: { port?: number } }) => void (a?.relayAddress?.port !== undefined && held.delete(a.relayAddress.port))) as never);
    const per = cfg.packetsPerSecond;
    const buckets = new Map<string, { n: number; at: number }>();
    server.on("beforeRelay", ((info: { username?: string; peer?: { ip?: string; port?: number } }, cb: (ok: boolean) => void) => {
      if (!relayMayReach(own, held, info.peer)) return cb(false);
      const k = info.username ?? "";
      const t = realClock.now();
      const b = buckets.get(k) ?? { n: per * 2, at: t };
      b.n = Math.min(per * 2, b.n + ((t - b.at) / 1000) * per);
      b.at = t;
      if (buckets.size > 5000) buckets.clear();
      buckets.set(k, b);
      if (b.n < 1) return cb(false);
      b.n -= 1;
      cb(true);
    }) as never);
    server.on("error", () => undefined);
    let up = 0;
    const want = cfg.listen.length * (cfg.tcp ? 2 : 1);
    server.on("listening", ((info: { port: number }) => {
      if (++up === want) send({ t: "ready", port: info.port });
    }) as never);
    server.listen(
      cfg.listen.flatMap((address) => [
        { port: cfg.port, address, transport: "udp" },
        ...(cfg.tcp ? [{ port: cfg.port, address, transport: "tcp" }] : []),
      ]) as never,
    );
  } catch (e) {
    send({ t: "failed", why: e instanceof Error ? e.message : "failed" });
  }
});
process.on("disconnect", () => process.exit(0));
