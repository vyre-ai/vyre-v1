// The one network guard for an address a person typed (a local model, a custom OpenAI-compatible endpoint): never link-local, and on a node that is not the caller's own computer never loopback or private
// either; the socket then connects to the address that was checked, so a name that answers differently the second time (DNS rebinding) changes nothing. Redirects are not followed.
// The same file holds `refusalOf`, the guard of the sandbox proxies and of every server-side fetch that must not be pointed inward.
// Used by the provider probe (host/src/seams/vault.ts) and by the API drivers' guarded fetch (agent/src/drivers/open), which streams.
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { refusesAddress, reservedAddress } from "./address-guard.ts";
import { approvedAddressAllowed, approvedFor, localServices, privateAddress } from "./local-services.ts";

/** An address the probe may not reach (SSRF): link-local always (cloud metadata is 169.254.169.254); loopback, private, unique-local and unspecified unless this is the caller's own computer. */
export function blockedAddress(ip: string, own: boolean): string | null {
  // The shared address list first: it covers the forms the lines below do not (multicast, reserved, benchmarking, NAT64, 6to4, a mapped address written in hex).
  if (own ? reservedAddress(ip) : net.isIP(ip) !== 0 && refusesAddress(ip)) return "a reserved address";
  const v4 = (a: number, b: number): string | null => {
    if (a === 169 && b === 254) return "a link-local address";
    if (own) return null;
    if (a === 127) return "a loopback address";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "a private network address";
    if (a === 0) return "an unspecified address";
    if (a === 100 && b >= 64 && b <= 127) return "a shared network address";
    return null;
  };
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return v4(a!, b!);
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    const mapped = /^::ffff:(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(low);
    if (mapped) return v4(Number(mapped[1]), Number(mapped[2]));
    const first = parseInt(low.split(":")[0] || "0", 16);
    if ((first & 0xffc0) === 0xfe80) return "a link-local address";
    if (own) return null;
    if (low === "::1") return "a loopback address";
    if (low === "::") return "an unspecified address";
    if ((first & 0xfe00) === 0xfc00) return "a private network address";
    return null;
  }
  return "not an address";
}

/** Where a local model may be reached from this node: http or https, and every address its name resolves to allowed (a name that resolves to a refused address is refused whole). `ips` are the addresses to connect to. */
export async function checkModelAddress(
  address: string,
  own: boolean,
  resolve: (host: string) => Promise<string[]> = async (h) =>
    (await dns.lookup(h, { all: true })).map((r) => r.address),
  /** True: an address a Space admin approved under "Services on this server" (lib/local-services.ts) is allowed, and only that address. */
  approved = false,
): Promise<{ why: string } | { url: URL; ips: string[] }> {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return { why: "That is not an address." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { why: "A local model is reached over http or https." };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  let ips: string[];
  try {
    ips = net.isIP(host) ? [host] : await resolve(host);
  } catch {
    return { why: "That address could not be found." };
  }
  if (!ips.length) return { why: "That address could not be found." };
  // an endpoint an admin approved: the one host, port and path, and only to a private or loopback address that is not metadata (a name that came to resolve elsewhere is refused whole)
  if (approved && approvedFor(localServices(), u) !== undefined) {
    if (ips.every((ip) => approvedAddressAllowed(ip))) return { url: u, ips };
    return { why: "That approved service did not answer from a private address, so it was not reached." };
  }
  for (const ip of ips) {
    const why = blockedAddress(ip, own);
    if (why) return { why: own ? "That address is not allowed." : `A local model on this server cannot be ${why}.` };
  }
  return { url: u, ips };
}

/** Null when the address may be probed from this node, else why not. */
export async function refuseModelAddress(
  address: string,
  own: boolean,
  resolve?: (host: string) => Promise<string[]>,
): Promise<string | null> {
  const r = await checkModelAddress(address, own, resolve);
  return "why" in r ? r.why : null;
}

export interface PinnedResponse {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}
export type PinnedRequest = (
  url: URL,
  o: { headers: Record<string, string>; ips: readonly string[]; timeoutMs?: number },
) => Promise<PinnedResponse>;

/**
 * GET `url` connecting to one of `ips` (the addresses that were checked), whatever the name would resolve to now: the Host header and the TLS server name stay the name\'s, the socket goes to the checked
 * address. A redirect is not followed (it answers as a non-ok status). This is what closes the gap between checking an address and connecting to it (DNS rebinding).
 */
export const pinnedGet: PinnedRequest = (url, o) =>
  new Promise((resolve, reject) => {
    const secure = url.protocol === "https:";
    const lib = secure ? https : http;
    const ips = [...o.ips];
    const req = lib.request(
      {
        host: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || (secure ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: { ...o.headers, host: url.host },
        ...(secure ? { servername: net.isIP(url.hostname) ? undefined : url.hostname } : {}),
        lookup: (_host: string, opts: { all?: boolean }, cb: (err: Error | null, a: unknown, f?: number) => void) => {
          const pick = ips.map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
          if (opts && opts.all) cb(null, pick);
          else cb(null, pick[0]!.address, pick[0]!.family);
        },
        timeout: o.timeoutMs ?? 10_000,
      } as http.RequestOptions,
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > 1_000_000) {
            req.destroy(new Error("too large"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            json: async () => JSON.parse(Buffer.concat(chunks).toString("utf8")),
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });

/** The shape the API drivers' Fetch port has (agent/src/drivers/api/types.ts), written structurally so lib imports nothing. */
export interface GuardedInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}
export interface GuardedResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body: AsyncIterable<Uint8Array> | null;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export class AddressRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddressRefused";
  }
}

/**
 * A fetch for the drivers that talk to an address a person gave: every call checks the address (checkModelAddress) and then connects to one of the checked ips. The response body streams (server-sent
 * events pass through). Aborting the signal destroys the socket. `own` is true when the caller's own computer is the one asked (loopback and private allowed); link-local is never allowed.
 */
export function createGuardedFetch(o: {
  own: boolean;
  resolve?: (host: string) => Promise<string[]>;
  /** Also reach the endpoints a Space admin approved under "Services on this server" (remote MCP servers do; a local model's address does not). */
  approved?: boolean;
  /**
   * Asked at each call: when true, every address the name answers with must be loopback or private, or the call is refused. A server counted as a free local one (keyless, on this computer or its network) is
   * held to it, so that free means the connection really was private, whatever an earlier lookup said.
   */
  requirePrivate?: () => boolean;
}): (url: string, init: GuardedInit) => Promise<GuardedResponse> {
  return async (address, init) => {
    const checked = await checkModelAddress(address, o.own, o.resolve, o.approved === true);
    if ("why" in checked) throw new AddressRefused(checked.why);
    if (o.requirePrivate?.() === true && !checked.ips.every((ip) => privateAddress(ip)))
      throw new AddressRefused("This server is counted as a free local one, but its name answers with an address that is not on this computer or its network.");
    const url = checked.url;
    const secure = url.protocol === "https:";
    const ips = checked.ips;
    return new Promise<GuardedResponse>((resolve, reject) => {
      const req = (secure ? https : http).request(
        {
          host: url.hostname.replace(/^\[|\]$/g, ""),
          port: url.port || (secure ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method: init.method,
          headers: {
            ...init.headers,
            host: url.host,
            ...(init.body !== undefined ? { "content-length": String(Buffer.byteLength(init.body)) } : {}),
          },
          ...(secure ? { servername: net.isIP(url.hostname.replace(/^\[|\]$/g, "")) ? undefined : url.hostname } : {}),
          lookup: (_host: string, opts: { all?: boolean }, cb: (err: Error | null, a: unknown, f?: number) => void) => {
            const pick = ips.map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
            if (opts && opts.all) cb(null, pick);
            else cb(null, pick[0]!.address, pick[0]!.family);
          },
        } as http.RequestOptions,
        (res) => {
          const status = res.statusCode ?? 0;
          let used = false;
          const drain = async (): Promise<string> => {
            const parts: Buffer[] = [];
            for await (const c of res) parts.push(c as Buffer);
            return Buffer.concat(parts).toString("utf8");
          };
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: {
              get: (n) => {
                const v = res.headers[n.toLowerCase()];
                return Array.isArray(v) ? v.join(", ") : (v ?? null);
              },
            },
            body: {
              [Symbol.asyncIterator]: () => {
                used = true;
                return (res as unknown as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
              },
            },
            text: async () => (used ? "" : drain()),
            json: async () => JSON.parse(await drain()) as unknown,
          });
        },
      );
      const abort = (): void => req.destroy(new Error("aborted"));
      if (init.signal.aborted) abort();
      else init.signal.addEventListener("abort", abort, { once: true });
      req.on("error", reject);
      req.on("close", () => init.signal.removeEventListener("abort", abort));
      if (init.body !== undefined) req.write(init.body);
      req.end();
    });
  };
}

// ---- one function for every proxy and fetch: an address read into words, the IPv4 addresses it stands for checked too, an unreadable one refused -----------------------------------------------

export interface Cidr {
  address: string;
  prefix: number;
  family: 4 | 6;
}

function v4num(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((n) => n > 255)) return null;
  return (((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]!) >>> 0;
}

/** An IPv6 address as eight 16-bit words, or null. Accepts `::` and an IPv4 tail. */
function v6words(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const pct = s.indexOf("%");
  if (pct >= 0) s = s.slice(0, pct);
  if (!net.isIPv6(s)) return null;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const n = v4num(tail[1]!);
    if (n === null) return null;
    s = `${s.slice(0, -tail[1]!.length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, rest] = s.includes("::") ? (s.split("::") as [string, string]) : [s, null];
  const a = head === "" ? [] : head.split(":");
  const b = rest === null ? [] : rest === "" ? [] : rest.split(":");
  const fill = rest === null ? 0 : 8 - a.length - b.length;
  const words = [...a, ...Array(fill).fill("0"), ...b].map((w) => parseInt(w, 16));
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}

export function inCidr(ip: string, c: Cidr): boolean {
  if (c.family === 4) {
    const a = v4num(ip),
      b = v4num(c.address);
    if (a === null || b === null) return false;
    if (c.prefix <= 0) return true;
    const mask = c.prefix >= 32 ? 0xffffffff : (~0 << (32 - c.prefix)) >>> 0;
    return (a & mask) >>> 0 === (b & mask) >>> 0;
  }
  const a = v6words(ip),
    b = v6words(c.address);
  if (!a || !b) return false;
  let bits = Math.max(0, Math.min(128, c.prefix));
  for (let i = 0; i < 8 && bits > 0; i++, bits -= 16) {
    const m = bits >= 16 ? 0xffff : (0xffff << (16 - bits)) & 0xffff;
    if ((a[i]! & m) !== (b[i]! & m)) return false;
  }
  return true;
}

/** A dotted IPv4 address from two 16-bit words. */
const dotted = (hi: number, lo: number): string => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * The IPv4 addresses an IPv6 literal stands for, whatever its spelling: IPv4-mapped (::ffff:a.b.c.d, however the words are written), IPv4-compatible (::a.b.c.d), NAT64 (64:ff9b::/96) and 6to4
 * (2002:AABB:CCDD::). The literal is read into words once, so a form with leading zeros, a long form or a hex tail all come out the same.
 */
export function innerV4(ip: string): string[] {
  const w = v6words(ip);
  if (!w) return [];
  const zero5 = w.slice(0, 5).every((x) => x === 0);
  const out: string[] = [];
  if (zero5 && w[5] === 0xffff) out.push(dotted(w[6]!, w[7]!)); // mapped
  if (w.slice(0, 4).every((x) => x === 0) && w[4] === 0xffff && w[5] === 0) out.push(dotted(w[6]!, w[7]!)); // translated (SIIT)
  if (zero5 && w[5] === 0 && !(w[6] === 0 && w[7]! <= 1)) out.push(dotted(w[6]!, w[7]!)); // compatible
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) out.push(dotted(w[6]!, w[7]!)); // NAT64
  if (w[0] === 0x2002) out.push(dotted(w[1]!, w[2]!)); // 6to4
  return out;
}

/** What is never reached, on any rule: this host, link-local (cloud metadata included), carrier-grade NAT, unspecified, multicast, reserved, broadcast, Teredo, and the IPv6 metadata address. */
const NEVER: readonly Cidr[] = [
  { address: "0.0.0.0", prefix: 8, family: 4 },
  { address: "100.64.0.0", prefix: 10, family: 4 },
  { address: "127.0.0.0", prefix: 8, family: 4 },
  { address: "169.254.0.0", prefix: 16, family: 4 },
  { address: "192.0.0.0", prefix: 24, family: 4 },
  { address: "198.18.0.0", prefix: 15, family: 4 },
  { address: "224.0.0.0", prefix: 3, family: 4 },
  { address: "::", prefix: 128, family: 6 },
  { address: "::1", prefix: 128, family: 6 },
  { address: "fe80::", prefix: 10, family: 6 },
  { address: "ff00::", prefix: 8, family: 6 },
  { address: "2001::", prefix: 32, family: 6 },
  { address: "fd00:ec2::254", prefix: 128, family: 6 },
];

/**
 * Why an address may not be reached by any server on someone's say-so, or null when it may. `own` are the networks to refuse (this machine's own addresses, Docker's networks). One function for every proxy: the literal is read into bytes,
 * the IPv4 addresses it stands for are checked as well as the address itself, and an address that cannot be read, or carries a zone, is refused. `allowLan`: a private or unique-local address is reached
 * (agents keep the local network); everything else above still is not.
 */
export function refusalOf(
  ip: string,
  own: readonly Cidr[],
  o: { allowLan?: boolean } = {},
): "private_address" | "own_network" | null {
  if (ip.includes("%") || (!net.isIPv4(ip) && !net.isIPv6(ip))) return "private_address";
  const all = [ip, ...innerV4(ip)];
  for (const c of all) {
    const fam = net.isIPv4(c) ? 4 : 6;
    if (NEVER.some((r) => r.family === fam && inCidr(c, r))) return "private_address";
    if (o.allowLan !== true && refusesAddress(c)) return "private_address";
    if (reservedAddress(c)) return "private_address";
  }
  for (const c of all) {
    const fam = net.isIPv4(c) ? 4 : 6;
    // the machine's own address, and every address on a network it sits on: a person's LAN that uses public addresses, a server's neighbours in the same block
    if (own.some((r) => r.family === fam && inCidr(c, r))) return "own_network";
  }
  return null;
}
