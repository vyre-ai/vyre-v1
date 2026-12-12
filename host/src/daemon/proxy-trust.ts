// Who is calling, and over what kind of link, when a proxy sits in front of this server. The one answer for every place that asks "is this https" or "which address is this".
//
// The rule: a request's forwarded headers (X-Forwarded-For, X-Forwarded-Proto, CF-Connecting-IP) are believed only when the socket peer is a hop the admin trusts. A hop is trusted when it is on this
// machine (loopback, as before) or inside VYRE_TRUSTED_PROXIES, a comma list of addresses and CIDR blocks the admin named. Nothing else is ever trusted, and "everyone" cannot be written (a block wider than /8 for IPv4 or /16 for IPv6 is refused).
// From an untrusted peer every forwarded header is ignored: the address is the peer, the link is secure only if TLS ended here.
//
// For a trusted peer:
//   secure   X-Forwarded-Proto says https (the first value). A loopback peer that says nothing counts as secure, as it always did (a process on this machine). A trusted non-loopback hop must say https.
//   address  CF-Connecting-IP when the trust list carries the flag `cf` (Cloudflare overwrites that header; a plain proxy does not, so it is never believed without the flag), else the right-most X-Forwarded-For entry
//            that is not itself a trusted hop (each trusted hop appended the address it saw, so walking from the right passes the hops and stops at the first stranger). When every entry is a trusted hop, the left-most.
//
// The loopback-only doors (/local/*: the daemon's stop, the Chrome and team-link routes, the local Vault key) do NOT use this file. They test the raw socket and refuse a proxy header outright (local-key.ts isLocal).
import type http from "node:http";
import net from "node:net";
import { verifiedVisitor, visitorOfRequest } from "../seams/visitor-proof.ts";

interface Net {
  readonly v: 4 | 6;
  readonly base: bigint;
  readonly bits: number;
}
export interface Trust {
  readonly nets: readonly Net[];
  /** the admin said CF-Connecting-IP may be believed from a trusted hop (Cloudflare in front) */
  readonly cf: boolean;
  /** the setting as the admin wrote it, normalised: what status shows */
  readonly spec: string;
}

export const NO_TRUST: Trust = { nets: [], cf: false, spec: "" };
let current: Trust = NO_TRUST;
/** The trust this process runs with. Set once at boot (daemon.ts); tests set their own. */
export const trustNow = (): Trust => current;
export function setTrust(t: Trust): void {
  current = t;
}

/** An address as one plain string: no IPv4-mapped prefix, no zone, no brackets, lower case. */
export function normalizeIp(a: string | undefined | null): string {
  let s = String(a ?? "")
    .trim()
    .toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const z = s.indexOf("%");
  if (z >= 0) s = s.slice(0, z);
  if (s.startsWith("::ffff:") && net.isIPv4(s.slice(7))) s = s.slice(7);
  return s;
}

function toBig(ip: string): { v: 4 | 6; n: bigint } | null {
  const s = normalizeIp(ip);
  if (net.isIPv4(s)) {
    const p = s.split(".").map(Number);
    return { v: 4, n: (BigInt(p[0]!) << 24n) | (BigInt(p[1]!) << 16n) | (BigInt(p[2]!) << 8n) | BigInt(p[3]!) };
  }
  if (!net.isIPv6(s)) return null;
  let head = s;
  let tail = "";
  const dc = s.indexOf("::");
  if (dc >= 0) {
    head = s.slice(0, dc);
    tail = s.slice(dc + 2);
  }
  const part = (t: string): string[] => (t === "" ? [] : t.split(":"));
  const expand = (groups: string[]): string[] =>
    groups.flatMap((g) => {
      if (!g.includes(".")) return [g];
      const v4 = toBig(g);
      if (!v4) return ["0", "0"];
      return [((v4.n >> 16n) & 0xffffn).toString(16), (v4.n & 0xffffn).toString(16)];
    });
  const h = expand(part(head));
  const t = expand(part(tail));
  const fill = dc >= 0 ? 8 - h.length - t.length : 0;
  if (fill < 0 || (dc < 0 && h.length !== 8)) return null;
  const all = [...h, ...Array(fill).fill("0"), ...t];
  if (all.length !== 8) return null;
  let n = 0n;
  for (const g of all) n = (n << 16n) | BigInt(parseInt(g, 16));
  return { v: 6, n };
}

const inNet = (ip: string, x: Net): boolean => {
  const a = toBig(ip);
  if (!a || a.v !== x.v) return false;
  const total = x.v === 4 ? 32 : 128;
  const shift = BigInt(total - x.bits);
  return a.n >> shift === x.base >> shift;
};

export const isLoopbackIp = (a: string | undefined | null): boolean => {
  const s = normalizeIp(a);
  return s === "::1" || (net.isIPv4(s) && s.startsWith("127."));
};

/** Parse the setting. Throws one plain sentence naming the entry that is wrong; the daemon catches it, trusts no extra proxy and says so (daemon.ts). */
export function parseTrust(spec: string | undefined | null): Trust {
  const nets: Net[] = [];
  let cf = false;
  const shown: string[] = [];
  for (const raw of String(spec ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (raw.toLowerCase() === "cf") {
      cf = true;
      shown.push("cf");
      continue;
    }
    const [addr, len, ...more] = raw.split("/");
    const big = toBig(addr ?? "");
    if (!big || more.length > 0)
      throw new Error(`VYRE_TRUSTED_PROXIES: "${raw}" is not an address, a CIDR block or "cf".`);
    const total = big.v === 4 ? 32 : 128;
    const bits = len === undefined ? total : /^\d{1,3}$/.test(len) ? Number(len) : -1;
    if (bits < 0 || bits > total) throw new Error(`VYRE_TRUSTED_PROXIES: "${raw}" has a bad prefix length.`);
    // a /0 block trusts everyone, and so does a pair of halves (0.0.0.0/1 and 128.0.0.0/1): a network wider than a /8 (IPv4) or a /16 (IPv6) is refused with the same sentence
    if (bits < (big.v === 4 ? 8 : 16))
      throw new Error(
        `VYRE_TRUSTED_PROXIES: "${raw}" would trust every address. Name the proxy's own address or its network instead.`,
      );
    nets.push({ v: big.v, base: big.n, bits });
    shown.push(raw);
  }
  return { nets, cf, spec: shown.join(",") };
}

const trustedHop = (ip: string, t: Trust): boolean => isLoopbackIp(ip) || t.nets.some((x) => inNet(ip, x));

type Headers = Readonly<Record<string, string | string[] | undefined>>;
const one = (h: Headers, k: string): string | undefined => {
  const v = h[k];
  return Array.isArray(v) ? v.join(", ") : v;
};

export interface Client {
  /** the socket's own peer, normalised ("" when there is none) */
  readonly peer: string;
  /** the caller's address as far as it can be known; the peer when no trusted hop vouches for another */
  readonly address: string;
  /** TLS ended on this link, or a trusted hop said it did */
  readonly secure: boolean;
  /** a trusted hop that is not on this machine is in front of this server */
  readonly viaProxy: boolean;
}

/** The core, on plain values so a header record (the gateway's) and a request (the routes') answer the same. */
export function clientFrom(
  remote: string | undefined | null,
  headers: Headers,
  encrypted = false,
  t: Trust = current,
): Client {
  const peer = normalizeIp(remote);
  const loop = isLoopbackIp(peer);
  const trusted = loop || t.nets.some((x) => inNet(peer, x));
  if (!trusted) return { peer, address: peer || "unknown", secure: encrypted, viaProxy: false };

  const proto = one(headers, "x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const secure = encrypted || (proto === undefined ? loop : proto === "https");

  let address = "";
  if (t.cf) {
    const c = normalizeIp(one(headers, "cf-connecting-ip"));
    if (c !== "" && net.isIP(c) !== 0) address = c;
  }
  if (address === "") {
    const entries = (one(headers, "x-forwarded-for") ?? "")
      .split(",")
      .map((e) => normalizeIp(e))
      .filter((e) => e !== "");
    if (entries.length > 0) {
      let pick: string | undefined;
      for (let i = entries.length - 1; i >= 0; i--) {
        if (net.isIP(entries[i]!) === 0) break; // a hop wrote something that is not an address: do not guess, the peer stands
        if (!trustedHop(entries[i]!, t)) {
          pick = entries[i];
          break;
        }
        if (i === 0) pick = entries[0];
      }
      if (pick) address = pick;
    }
  }
  return { peer, address: (address || peer || "unknown").slice(0, 64), secure, viaProxy: !loop };
}

/** The same for a request. */
export function clientOf(
  req: Pick<http.IncomingMessage, "headers"> & { socket: { remoteAddress?: string | undefined; encrypted?: boolean } },
  t: Trust = current,
): Client {
  const c = clientFrom(req.socket.remoteAddress, req.headers, req.socket.encrypted === true, t);
  // a request the relay carried to this daemon on loopback names its visitor with a MAC only this process can make (seams/visitor-proof.ts); that visitor is the caller, the hop itself stays what it was
  if (verifiedVisitor(req)) {
    const v = normalizeIp(visitorOfRequest(req));
    if (v) return { ...c, address: v };
  }
  return c;
}

// ---- what the doctor reports: a hop that is not trusted but sends forwarded headers is a proxy nobody told the server about (a Space behind a tunnel, 10 Dec 2026: every caller looked like the Docker bridge).
/** Every header this file reads, or counts, to decide who is calling or how: the relay seam removes all of them from what a visitor writes (seams/relay.ts), so a header added here is removed there with it. */
export const FORWARD_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-forwarded-host",
  "forwarded",
  "x-real-ip",
  "cf-connecting-ip",
];
const stray = new Map<string, { count: number; last: number }>();
const STRAY_MAX = 16;

/** Called once per request by the listener: counts forwarded headers that arrived from a peer this server does not trust. Keeps peers (the proxy's own address), never a client address. */
export function noteForwarded(
  req: Pick<http.IncomingMessage, "headers"> & { socket: { remoteAddress?: string | undefined } },
  now: number = Date.now(),
  t: Trust = current,
): void {
  const peer = normalizeIp(req.socket.remoteAddress);
  if (peer === "" || trustedHop(peer, t)) return;
  if (!FORWARD_HEADERS.some((h) => req.headers[h] !== undefined)) return;
  const x = stray.get(peer);
  if (x) {
    x.count++;
    x.last = now;
    return;
  }
  if (stray.size >= STRAY_MAX) stray.delete(stray.keys().next().value as string);
  stray.set(peer, { count: 1, last: now });
}
export const strayForwarders = (): { peer: string; count: number; last: number }[] =>
  [...stray].map(([peer, v]) => ({ peer, ...v }));
export const resetStray = (): void => stray.clear();
