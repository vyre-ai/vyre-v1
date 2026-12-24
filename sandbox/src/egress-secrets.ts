// Secrets at the network edge (K4, DESIGN-kernel.md part 0; DESIGN-engine-2.md part 8). A process in a sandbox is never given a Vault value. It is given a placeholder: an opaque token, new for each secret in // standard-ok: one authority, one edge and one guard that belong together; split when the door slice lands
// each sandbox, that means nothing anywhere but at this proxy. When a request leaves through the proxy toward a host the Vault item allows, over TLS the proxy has answered itself, and carries the placeholder in
// a header, the proxy puts the value in on the way out. Toward any other host the placeholder is left as it is, and the attempt is an event with the host and the item, never the value.
//
// What this does and does not cover:
//   - Headers only (including HTTP Basic, where the placeholder stands in the password). A placeholder in a URL or a body is never filled.
//   - HTTPS only. A request over plain http is never filled: the value would cross the network in the clear.
//   - Exact host names only, no wildcard; a name that is itself a public suffix (github.io, co.uk) is refused.
//   - A host is answered by the proxy (and so can be filled) only when an attached secret names it. Every other host is tunnelled untouched, and the proxy cannot see into it.
//   - The guarantee is that a key is sent only to hosts its owner allowed. An allowed host that transforms the key and returns it is outside what the edge can stop; the edge reads each answer to a filled
//     request for the value in the spellings below and withholds the answer on a hit, as a second line.
//   - A secret that must be a file (a sign-in file a CLI reads) cannot be a placeholder; it is not handled here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { getDomain, parse } from "tldts";
import { createEdgeCa } from "./egress-ca.ts";
import type { EdgeCa } from "./egress-ca.ts";

/** A value the sandbox may use, and where it may be sent (the Vault item's allowed hosts: exact names). `paths` and `methods`, when given, narrow it further: a request is filled only when both match. */
export interface EdgeSecret {
  itemId: string;
  value: string;
  hosts: readonly string[];
  /** Path prefixes (each starting with "/"). Absent or empty: any path. */
  paths?: readonly string[];
  /** Upper-case methods. Absent or empty: any method. */
  methods?: readonly string[];
  /** The Vault handle the value came from: how a later check asks the Vault for it again (a run watched after the turn ended). Never the value. */
  ref?: string;
  /**
   * Places other than a header the placeholder may stand in, declared by the item's owner: `query:NAME` (a query parameter), `json:A.B` (a field of a JSON body, dotted for nesting) and `form:NAME` (a field of a
   * form body). A placeholder in any place not declared is left as it is.
   */
  places?: readonly string[];
}

const PLACE = /^(query|json|form):[A-Za-z0-9_.\-]{1,64}$/;
/** The largest request body the edge reads to fill a field in it. A larger one is refused (413) when the host holds a key that may stand in a body. */
export const MAX_FILLED_BODY = 1_048_576;

export class EdgeError extends Error {
  readonly code: "secret_no_hosts" | "secret_unfit" | "secret_bad_host";
  constructor(code: "secret_no_hosts" | "secret_unfit" | "secret_bad_host", message: string) {
    super(message);
    this.name = "EdgeError";
    this.code = code;
  }
}

const LABEL = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
const EXACT = new RegExp(`^(${LABEL}\\.)+[a-z]{2,63}$`);

/**
 * An exact host name (and, if the entry has one, its port) the edge may fill a key toward: lower case, ASCII (an international name is written in its punycode form), at least two labels, no trailing dot, no address, no wildcard, and not a bare
 * public suffix (github.io, co.uk, vercel.app) where anyone can register a name under it.
 */
export function exactHost(entry: string): boolean {
  const m = /^([^:]*)(?::(\d{1,5}))?$/.exec(entry);
  if (!m) return false;
  const h = m[1] as string;
  const port = m[2];
  if (port !== undefined && (String(Number(port)) !== port || Number(port) < 1 || Number(port) > 65535)) return false;
  // port 80 is plain http, where a key is never filled: an entry for it would do nothing, so it is refused rather than accepted
  if (port === "80") return false;
  if (h !== h.toLowerCase() || !EXACT.test(h)) return false;
  // a name under a public or a registered private suffix, not an invented one (db.corp, x.internal, foo.localhost)
  const p = parse(h, { allowPrivateDomains: true });
  return (p.isIcann === true || p.isPrivate === true) && getDomain(h, { allowPrivateDomains: true }) !== null;
}

/** The key an entry and a request meet at: the name for port 443, the name and the port for any other. An entry written with :443 is the name alone. A port is never taken off a request to make it match. */
export const hostKey = (host: string, port: number): string => (port === 443 ? host : `${host}:${port}`);

/** What Node will put in a header: tab, printable ASCII and the Latin-1 range. */
const HEADER_SAFE = /^[\t\x20-\x7e\x80-\xff]+$/;
const MIN_VALUE = 8;

/** What happened to the placeholders in one request's headers. Item ids only, except `values`, which stays inside the proxy. */
export interface EdgeFill {
  headers: Record<string, string | string[]>;
  filled: string[];
  withheld: string[];
  /** The path prefix of the item that matched, when the item names prefixes: the only part of a path that is ever recorded. */
  prefix?: string;
  /** The values that were put in, so the answer can be read for them. Never in an event. */
  values: string[];
}

export interface SecretEdge {
  /** Hold `s` and return the placeholder that stands for it. Throws EdgeError when it has no allowed hosts, names one that is not exact, or its value cannot be sent in a header. */
  attach(s: EdgeSecret): string;
  /** True when an attached secret allows this host: the proxy answers TLS itself for it. */
  holdsHost(host: string): boolean;
  /** The headers of a request to `host`, with the placeholders the item allows for that host, method and path replaced. */
  fill(
    host: string,
    headers: Readonly<Record<string, string | string[] | undefined>>,
    req?: { method: string; path: string },
  ): EdgeFill;
  /** The items whose placeholders are in these headers (a request that is never filled: plain http). */
  mentioned(headers: Readonly<Record<string, string | string[] | undefined>>): string[];
  /** The target with the placeholders in declared query parameters replaced; adds to `out` what it filled or withheld. */
  fillQuery(host: string, target: string, req: { method: string; path: string }, out: EdgeFill): string;
  /** Does an attached key for this host name a body place? Then the edge reads the request body. */
  wantsBody(host: string): boolean;
  /** The body with the placeholders in declared JSON or form fields replaced, or null when nothing in it changes (another type, not parseable, no placeholder). */
  fillBody(
    host: string,
    contentType: string,
    body: Buffer,
    req: { method: string; path: string },
    out: EdgeFill,
  ): Buffer | null;
  /** The chat and turn the use is for: what a recorded cost is tagged with. Set by whoever made the edge; the process inside never supplies it. */
  readonly context: { threadId?: string; turnId?: string; asker?: string };
  /** What is known of an attached item, without its value: where it may go and the handle it came from. Null for an item not attached. */
  detailsOf(
    itemId: string,
  ): { ref?: string; hosts: string[]; paths?: string[]; methods?: string[]; places?: string[] } | null;
  /** The authority a sandbox must trust, and the one the proxy answers with. Made on first use, constrained to the hosts attached by then; nothing can be attached after. */
  readonly ca: EdgeCa;
  /** Forget every value. The authority is dropped with the edge. */
  close(): void;
}

const PLACEHOLDER = /vyre_ph_[0-9a-f]{32}/g;

/** One edge per sandbox. */
export function createSecretEdge(
  o: {
    now?: () => number;
    threadId?: string;
    turnId?: string;
    asker?: string;
    /** Fill only in these headers (lower case). Elsewhere the placeholder is left as it is and the item is withheld. Absent: any header. */
    onlyHeaders?: ReadonlySet<string>;
  } = {},
): SecretEdge {
  const held = new Map<string, EdgeSecret>();
  let ca: EdgeCa | undefined;
  let closed = false;

  const allows = (s: EdgeSecret, host: string, req?: { method: string; path: string }): boolean => {
    if (!s.hosts.includes(host)) return false;
    if (s.methods && s.methods.length > 0 && !(req && s.methods.includes(req.method.toUpperCase()))) return false;
    if (
      s.paths &&
      s.paths.length > 0 &&
      !(req && s.paths.some((p) => req.path === p || req.path.startsWith(p.endsWith("/") ? p : `${p}/`)))
    )
      return false;
    return true;
  };

  const swap = (
    text: string,
    host: string,
    req: { method: string; path: string } | undefined,
    out: EdgeFill,
    place?: string,
  ): string =>
    text.replace(PLACEHOLDER, (p) => {
      const s = held.get(p);
      if (!s) return p; // not ours (made up, or from another sandbox): left as it is
      if (!allows(s, host, req) || (place !== undefined && !(s.places ?? []).includes(place))) {
        if (!out.withheld.includes(s.itemId)) out.withheld.push(s.itemId);
        return p;
      }
      if (!out.filled.includes(s.itemId)) out.filled.push(s.itemId);
      if (!out.values.includes(s.value)) out.values.push(s.value);
      if (s.paths && s.paths.length > 0 && req && out.prefix === undefined) {
        const hit = s.paths.find((p) => req.path === p || req.path.startsWith(p.endsWith("/") ? p : `${p}/`));
        if (hit !== undefined) out.prefix = hit;
      }
      return s.value;
    });

  const basic = (v: string, host: string, req: { method: string; path: string } | undefined, out: EdgeFill): string => {
    const m = /^(basic\s+)(\S+)$/i.exec(v);
    if (!m) return swap(v, host, req, out);
    const plain = Buffer.from(m[2] as string, "base64").toString("utf8");
    if (!plain.includes("vyre_ph_")) return v;
    return `${m[1]}${Buffer.from(swap(plain, host, req, out), "utf8").toString("base64")}`;
  };

  const context: { threadId?: string; turnId?: string; asker?: string } = {
    ...(o.asker ? { asker: o.asker } : {}),
    ...(o.threadId ? { threadId: o.threadId } : {}),
    ...(o.turnId ? { turnId: o.turnId } : {}),
  };
  return {
    context,
    get ca(): EdgeCa {
      if (!ca) {
        const names = [...new Set([...held.values()].flatMap((s) => s.hosts.map((h) => h.replace(/:\d+$/, ""))))];
        ca = createEdgeCa("Vyre sandbox", o.now, names);
      }
      return ca;
    },
    attach(s) {
      if (closed) throw new EdgeError("secret_unfit", "The sandbox's network edge is closed.");
      if (ca) throw new EdgeError("secret_unfit", "The sandbox's network edge is already in use.");
      if (s.hosts.length === 0)
        throw new EdgeError(
          "secret_no_hosts",
          "This key has no allowed hosts, so a sandbox cannot use it. Set the item's Allowed hosts (for example api.example.com) in the Vault.",
        );
      const bad = s.hosts.find((h) => !exactHost(h));
      if (bad !== undefined)
        throw new EdgeError(
          "secret_bad_host",
          `${bad} cannot be an allowed host for a sandbox: use a full lower-case name such as api.example.com (no wildcard, address or shared suffix).`,
        );
      // a value that Node would refuse in a header (a line break, a NUL, a character above U+00FF) cannot be sent in one at all
      if ((s.places ?? []).length > 20 || (s.places ?? []).some((p) => !PLACE.test(p)))
        throw new EdgeError("secret_unfit", "A place a key may stand in is query:name, json:name or form:name.");
      if (s.value.length < MIN_VALUE || !HEADER_SAFE.test(s.value))
        throw new EdgeError("secret_unfit", "This key cannot be sent in a header, so a sandbox cannot use it.");
      const placeholder = `vyre_ph_${crypto.randomBytes(16).toString("hex")}`;
      held.set(placeholder, {
        itemId: s.itemId,
        value: s.value,
        hosts: s.hosts.map((h) => (h.endsWith(":443") ? h.slice(0, -4) : h)),
        ...(s.paths ? { paths: [...s.paths] } : {}),
        ...(s.methods ? { methods: s.methods.map((m) => m.toUpperCase()) } : {}),
        ...(s.places ? { places: [...s.places] } : {}),
        ...(s.ref ? { ref: s.ref } : {}),
      });
      return placeholder;
    },
    detailsOf(itemId) {
      for (const s of held.values())
        if (s.itemId === itemId)
          return {
            hosts: [...s.hosts],
            ...(s.ref ? { ref: s.ref } : {}),
            ...(s.paths ? { paths: [...s.paths] } : {}),
            ...(s.methods ? { methods: [...s.methods] } : {}),
            ...(s.places ? { places: [...s.places] } : {}),
          };
      return null;
    },
    holdsHost(host) {
      for (const s of held.values()) if (s.hosts.includes(host)) return true;
      return false;
    },
    fill(host, headers, req) {
      const out: EdgeFill = { headers: {}, filled: [], withheld: [], values: [] };
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined) continue;
        if (o.onlyHeaders && !o.onlyHeaders.has(k.toLowerCase())) {
          for (const x of Array.isArray(v) ? v : [v])
            for (const m of x.matchAll(PLACEHOLDER)) {
              const s = held.get(m[0]);
              if (s && !out.withheld.includes(s.itemId)) out.withheld.push(s.itemId);
            }
          out.headers[k] = v;
          continue;
        }
        const one = (x: string): string =>
          k.toLowerCase() === "authorization" ? basic(x, host, req, out) : swap(x, host, req, out);
        out.headers[k] = Array.isArray(v) ? v.map(one) : one(v);
      }
      return out;
    },
    fillQuery(host, target, req, out) {
      const q = target.indexOf("?");
      if (q < 0 || !target.includes("vyre_ph_")) return target;
      const parts = target
        .slice(q + 1)
        .split("&")
        .map((pair) => {
          const eq = pair.indexOf("=");
          if (eq < 0) return pair;
          let name: string;
          let val: string;
          try {
            name = decodeURIComponent(pair.slice(0, eq).replace(/\+/g, " "));
            val = decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " "));
          } catch {
            return pair;
          }
          if (!val.includes("vyre_ph_")) return pair;
          const nv = swap(val, host, req, out, `query:${name}`);
          return nv === val ? pair : `${pair.slice(0, eq)}=${encodeURIComponent(nv)}`;
        });
      return `${target.slice(0, q)}?${parts.join("&")}`;
    },
    wantsBody(host) {
      for (const s of held.values())
        if (s.hosts.includes(host) && (s.places ?? []).some((p) => !p.startsWith("query:"))) return true;
      return false;
    },
    fillBody(host, contentType, body, req, out) {
      const text = body.toString("utf8");
      if (!text.includes("vyre_ph_")) return null;
      const type = contentType.toLowerCase();
      if (type.startsWith("application/json") || type.includes("+json")) {
        let doc: unknown;
        try {
          doc = JSON.parse(text);
        } catch {
          return null;
        }
        let changed = false;
        const walk = (v: unknown, at: string): unknown => {
          if (typeof v === "string") {
            if (!v.includes("vyre_ph_")) return v;
            const nv = swap(v, host, req, out, `json:${at}`);
            if (nv !== v) changed = true;
            return nv;
          }
          if (Array.isArray(v)) return v.map((x, i) => walk(x, at === "" ? String(i) : `${at}.${i}`));
          if (v !== null && typeof v === "object")
            return Object.fromEntries(
              Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x, at === "" ? k : `${at}.${k}`)]),
            );
          return v;
        };
        const next = walk(doc, "");
        return changed ? Buffer.from(JSON.stringify(next), "utf8") : null;
      }
      if (type.startsWith("application/x-www-form-urlencoded")) {
        const params = new URLSearchParams(text);
        let changed = false;
        const next = new URLSearchParams();
        for (const [k, v] of params) {
          const nv = v.includes("vyre_ph_") ? swap(v, host, req, out, `form:${k}`) : v;
          if (nv !== v) changed = true;
          next.append(k, nv);
        }
        return changed ? Buffer.from(next.toString(), "utf8") : null;
      }
      return null;
    },
    mentioned(headers) {
      const ids = new Set<string>();
      const look = (x: string): void => {
        for (const m of x.matchAll(PLACEHOLDER)) {
          const s = held.get(m[0]);
          if (s) ids.add(s.itemId);
        }
        const b = /^basic\s+(\S+)$/i.exec(x);
        if (b) look(Buffer.from(b[1] as string, "base64").toString("utf8"));
      };
      for (const v of Object.values(headers)) if (v !== undefined) for (const x of Array.isArray(v) ? v : [v]) look(x);
      return [...ids];
    },
    close() {
      closed = true;
      held.clear();
    },
  };
}

/** Headers some servers read to change the method of a request: refused on a request that carries a key. */
export const OVERRIDE_HEADERS = ["x-http-method-override", "x-http-method", "x-method-override"] as const;

/**
 * The path of a request target, ready to match against an item's prefixes, or null when it is not safe to: a dot segment, a backslash, a NUL, a semicolon, an empty segment, an encoded slash, dot, backslash,
 * semicolon or NUL, or a second layer of percent-encoding. Matching is on the decoded path; since nothing is refused that decodes differently, the target is sent on as it was written.
 */
export function safeTarget(target: string): string | null {
  const q = target.indexOf("?");
  const raw = q < 0 ? target : target.slice(0, q);
  if (!raw.startsWith("/")) return null;
  if (/%(2e|2f|5c|3b|00|25)/i.test(raw)) return null;
  let dec: string;
  try {
    dec = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (/[\\\0;]/.test(dec) || /%[0-9a-f]{2}/i.test(dec) || dec.includes("//")) return null;
  if (dec.split("/").some((seg) => seg === "." || seg === "..")) return null;
  return dec;
}

export { LeakError, leakForms, leakGuard } from "./egress-leak.ts";
export type { LeakGuard } from "./egress-leak.ts";

/**
 * Put the authority where the sandbox can read it (a folder the sandbox is given, read-only is enough) and return the environment that makes the usual tools trust it: Node adds it to its own list, the
 * others read a bundle (the roots Node ships, plus the authority), since a variable that names a bundle replaces the system's. Only the certificate is written; the key never leaves this process.
 */
export function writeEdgeTrust(dir: string, edge: Pick<SecretEdge, "ca">): Record<string, string> {
  const caFile = path.join(dir, "vyre-edge-ca.pem");
  const bundle = path.join(dir, "vyre-edge-bundle.pem");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(caFile, edge.ca.pem, { mode: 0o644 });
  fs.writeFileSync(bundle, `${tls.rootCertificates.join("\n")}\n${edge.ca.pem}`, { mode: 0o644 });
  return {
    NODE_EXTRA_CA_CERTS: caFile,
    SSL_CERT_FILE: bundle,
    CURL_CA_BUNDLE: bundle,
    REQUESTS_CA_BUNDLE: bundle,
    GIT_SSL_CAINFO: bundle,
    PIP_CERT: bundle,
    npm_config_cafile: bundle,
    CARGO_HTTP_CAINFO: bundle,
  };
}
