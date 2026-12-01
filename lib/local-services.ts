// "Services on this server" (rc.48): a Space admin approves specific endpoints on the server's own computer or network (a Document Studio on the same Mac, reached from the containers as
// http://host.docker.internal:4460), and the network guard (lib/net-guard.ts, lib/public-fetch.ts) lets exactly those through for remote MCP servers and the automation HTTP step.
// Everything else private stays refused, and cloud metadata addresses are refused whatever is approved. This file holds the pure parts: what an approvable address is, how a request is matched
// to an approval, which resolved addresses an approved endpoint may connect to, and the one place the host installs the current list.
import { isIP } from "node:net";
import { normalizedHost } from "./address-guard.ts";

export interface LocalService {
  scheme: "http" | "https";
  /** host.docker.internal, host.lima.internal, localhost, or a private address the admin typed (lower case, no brackets). */
  host: string;
  port: number;
  /** Starts with "/" and ends without one; absent means the whole host and port. */
  pathPrefix?: string;
}

/** Names that stand for the computer a server runs on, as its containers see it. */
export const LOCAL_NAMES: readonly string[] = ["host.docker.internal", "host.lima.internal", "localhost"];

/** Cloud metadata endpoints, refused whatever is approved: by name and by address. */
const METADATA_NAMES = new Set(["metadata.google.internal", "metadata", "instance-data"]);
const METADATA_V6 = /^fd00:ec2::254$/i;

function v4Of(ip: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [number, number, number, number];
  return p.every((n) => n >= 0 && n <= 255) ? p : null;
}

/** An IPv4-mapped IPv6 address (::ffff:a.b.c.d or its hex form), as the IPv4 address it wraps. */
function unmapped(ip: string): string {
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (dotted) return dotted[1]!;
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return ip;
}

/** Why an address is never approved or connected to (link-local, which holds cloud metadata, unspecified, multicast and reserved ranges), or null. */
export function neverAddress(raw: string): string | null {
  const ip = unmapped(normalizedHost(raw));
  const v4 = v4Of(ip);
  if (v4) {
    const [a, b, c] = v4;
    if (a === 169 && b === 254) return "a link-local address (where cloud metadata lives)";
    if (a === 0) return "an unspecified address";
    if (a >= 224) return "a multicast or reserved address";
    if (a === 192 && b === 0 && c === 0) return "a reserved address";
    if (a === 198 && (b === 18 || b === 19)) return "a reserved address";
    return null;
  }
  if (isIP(ip) === 6) {
    const low = ip.toLowerCase();
    if (METADATA_V6.test(low)) return "a cloud metadata address";
    const first = parseInt(low.split(":")[0] || "0", 16);
    if ((first & 0xffc0) === 0xfe80) return "a link-local address";
    if (low === "::") return "an unspecified address";
    if ((first & 0xff00) === 0xff00) return "a multicast address";
    return null;
  }
  return "not an address";
}

/** Is the address on the computer itself or a private network (loopback, 10/8, 172.16/12, 192.168/16, ::1, fc00::/7)? */
export function privateAddress(raw: string): boolean {
  const ip = unmapped(normalizedHost(raw));
  const v4 = v4Of(ip);
  if (v4) {
    const [a, b] = v4;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (isIP(ip) === 6) {
    const low = ip.toLowerCase();
    if (low === "::1") return true;
    const first = parseInt(low.split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00;
  }
  return false;
}

/**
 * May a request to an approved endpoint connect to this resolved address? Only a loopback or private address that is not a metadata or link-local one: an approved name that came to resolve
 * to a public address, or to cloud metadata, is refused (so a poisoned answer for host.docker.internal reaches nothing).
 */
export function approvedAddressAllowed(ip: string): boolean {
  return neverAddress(ip) === null && privateAddress(ip);
}

const PORT_OF = { "http:": 80, "https:": 443 } as const;

/** The path prefix in its one form: "/", no query or fragment, no dot segments, no doubled slash, no trailing slash. Null when it is not a path. */
export function cleanPrefix(raw: string): string | null | undefined {
  const text = raw.trim();
  if (text === "" || text === "/") return undefined;
  if (!text.startsWith("/") || /[?#\\\s]/.test(text) || text.includes("//")) return null;
  const parts = text.replace(/\/+$/, "").split("/").slice(1);
  if (parts.some((p) => p === "" || p === "." || p === ".." || /%2e|%2f|%5c/i.test(p))) return null;
  return `/${parts.join("/")}`;
}

export type Parsed = { service: LocalService } | { why: string };

/**
 * What an admin typed ("http://host.docker.internal:4460/api", or the same in pieces) as one approvable endpoint. The host is one of the names that stand for this computer or a private address the
 * admin typed; a port is required (an approval is for one port); metadata and link-local addresses are never approved.
 */
export function parseLocalService(text: string): Parsed {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return { why: "That is not an address. Write it like http://host.docker.internal:4460" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { why: "Use an http or https address." };
  if (u.username !== "" || u.password !== "") return { why: "Leave the username and password out of the address." };
  if (u.search !== "" || u.hash !== "")
    return { why: "Leave the question mark and what follows it out of the address." };
  const host = normalizedHost(u.hostname);
  if (host === "") return { why: "That address has no host." };
  if (METADATA_NAMES.has(host)) return { why: "That is a cloud metadata address. It is never allowed." };
  // a URL drops its scheme's own port (http://host:80 reads as no port), so the typed one is read from the text
  const typed = /^https?:\/\/(?:\[[^\]]+\]|[^/:?#]+):(\d+)(?:[/?#]|$)/i.exec(text.trim());
  if (u.port === "" && !typed) return { why: "Add the port, like :4460. An approval is for one port." };
  const port = u.port !== "" ? Number(u.port) : Number(typed![1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { why: "That port is not a port number." };
  if (isIP(host) !== 0) {
    const never = neverAddress(host);
    if (never) return { why: `That is ${never}. It is never allowed.` };
    if (!privateAddress(host))
      return { why: "That is a public address, which needs no approval. Only this computer and private networks do." };
  } else if (!LOCAL_NAMES.includes(host)) {
    return {
      why: `Only ${LOCAL_NAMES.join(", ")} or a private address can be approved. A name on the internet is reached without approval.`,
    };
  }
  const prefix = cleanPrefix(u.pathname);
  if (prefix === null) return { why: "That path is not allowed." };
  return {
    service: {
      scheme: u.protocol === "https:" ? "https" : "http",
      host,
      port,
      ...(prefix !== undefined ? { pathPrefix: prefix } : {}),
    },
  };
}

/** The address a service stands for, as shown and stored: scheme://host:port/prefix. */
export function serviceAddress(s: LocalService): string {
  return `${s.scheme}://${s.host.includes(":") ? `[${s.host}]` : s.host}:${s.port}${s.pathPrefix ?? ""}`;
}

/** Does this request address fall under an approved endpoint? Same scheme, same host, same port, and a path that is the prefix or lies below it (at a segment, so /api does not cover /apix). */
export function serviceMatches(s: LocalService, url: URL): boolean {
  if (url.protocol !== `${s.scheme}:`) return false;
  if (url.username !== "" || url.password !== "") return false;
  if (normalizedHost(url.hostname) !== s.host) return false;
  if (Number(url.port || PORT_OF[url.protocol as "http:" | "https:"]) !== s.port) return false;
  if (s.pathPrefix === undefined) return true;
  return url.pathname === s.pathPrefix || url.pathname.startsWith(`${s.pathPrefix}/`);
}

/** The approved endpoint a request address falls under, or undefined. */
export function approvedFor(list: readonly LocalService[], address: string | URL): LocalService | undefined {
  let url: URL;
  try {
    url = typeof address === "string" ? new URL(address) : address;
  } catch {
    return undefined;
  }
  return list.find((s) => serviceMatches(s, url));
}

/**
 * May something on this server reach host:port (and the path, when given) because an admin approved it? Reads the installed list each time, so a removal applies on the next ask. The host is the
 * name as typed in the approval (host.docker.internal, localhost, a private address), compared lower case and without brackets; with no scheme given an approval of either scheme counts.
 */
export function allowsLocal(host: string, port: number, path = "/", scheme?: "http" | "https"): boolean {
  const h = normalizedHost(host);
  const p = path.startsWith("/") ? path : `/${path}`;
  return localServices().some(
    (s) =>
      s.host === h &&
      s.port === port &&
      (scheme === undefined || s.scheme === scheme) &&
      (s.pathPrefix === undefined || p === s.pathPrefix || p.startsWith(`${s.pathPrefix}/`)),
  );
}

// ---- the installed list ----

let current: (() => readonly LocalService[]) | null = null;

/** The host installs where the approved list is read from (the Space's own table); null removes it (nothing is approved). */
export function setLocalServices(next: (() => readonly LocalService[]) | null): void {
  current = next;
}

/** Removes the installed read, but only when it is still this one (a second daemon in the same process may have installed its own since). */
export function clearLocalServices(mine: () => readonly LocalService[]): void {
  if (current === mine) current = null;
}

/** The approved endpoints now (read each time, so an approval or a removal takes effect at once). Empty when none is installed or the read fails. */
export function localServices(): readonly LocalService[] {
  if (!current) return [];
  try {
    return current();
  } catch {
    return [];
  }
}
