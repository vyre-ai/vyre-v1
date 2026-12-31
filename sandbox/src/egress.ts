// The egress allow-list proxy (S8, spec 4.17): the only way out of a sandbox. A process in the sandbox has no route to anything but this proxy (the container's network is internal, Seatbelt allows
// only this port on loopback, bwrap points the process here), and the proxy lets a connection through only to a host the person's sandbox is allowed to name.
//
//   CONNECT host:443   tunnelled, for HTTPS. The proxy sees the name and port, never the bytes.
//   GET http://host/   forwarded, for plain HTTP, with hop-by-hop headers removed.
//
// Two rules (egress-policy.ts). A list: the name is matched against the allow-list as written (policy.hostAllowed), IP literals are refused (the list is by name), and ports are 443 and 80 unless
// the caller says otherwise. Public (owner ruling 3 Nov): any name or public address on any port, except Vyre's own ports. Either way a name is resolved here, once; every address must be public
// (no loopback, private, link-local or metadata address) and off this machine's own networks, so a name that points inside is refused, a DNS answer that changes between check and connect cannot
// matter, and the connection goes to the address that was checked. A host that does not answer is refused after `connectMs` with 502, never a hang. Events carry the host and port and the verdict,
// never a path, a header or a byte.
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";
import { hostAllowed } from "./policy.ts";
import { keyUseRecorded, recordKeyUse } from "./egress-ledger.ts";
import type { KeyUseEntry } from "./egress-ledger.ts";
import { METERED_BODY_LIMIT, PRICES, costOf, pendingRun, recordSpend, scanner } from "./egress-meter.ts";
import { registerPending } from "./egress-sweep.ts";
import type { Pending } from "./egress-sweep.ts";
import { MAX_FILLED_BODY, OVERRIDE_HEADERS, hostKey, leakGuard, safeTarget } from "./egress-secrets.ts";
import type { SecretEdge } from "./egress-secrets.ts";
import { VYRE_PORTS, addressRefusal, ownNetworks, refusalOf, targetOf } from "./egress-policy.ts";
import type { Cidr, EgressRule } from "./egress-policy.ts";

export type Verdict = "allow" | "deny";
export interface EgressEvent {
  verdict: Verdict;
  host: string;
  port: number;
  reason:
    | "ok"
    | "not_listed"
    | "bad_port"
    | "private_address"
    | "own_network"
    | "no_address"
    | "bad_request"
    | "busy"
    | "unreachable";
  /**
   * A Vault key's placeholder was in this request (egress-secrets.ts): `filled` when the proxy put the value in (the host is one the item allows), `withheld` when it left the placeholder as it was (any
   * other host, or plain http). The item's id only, never the value or the placeholder.
   */
  secret?: {
    itemId: string;
    action: "filled" | "withheld" | "answer_withheld" | "spend_unrecorded" | "metering_missed";
    method?: string;
    path?: string;
    bytes?: number;
  };
}

/** A host name the proxy answers itself instead of dialling out: the Space's own git address for a walled engine (modules/engine/github-session.ts). It never reaches the allow-list or the network. */
export interface LocalRoute {
  host: string;
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
}

export interface EgressOptions {
  /** Read at each request. Absent or null: no local host. */
  local?: () => LocalRoute | null;
  /** Host patterns, or a function so the list can change while the proxy runs (a policy change takes effect on the next connection). */
  allow: readonly string[] | (() => readonly string[]);
  /** The rule (egress-policy.ts). When given it decides, and `allow` is not read. A function lets it change under a running proxy. */
  rule?: EgressRule | (() => EgressRule);
  /** The list rule's ports. Default 443 and 80. The public rule takes any port but Vyre's own. */
  ports?: readonly number[];
  /** This machine's networks, refused whatever the rule. Default: read from the system every 30 s. */
  ownNetworks?: () => readonly Cidr[];
  /** Give up on a host that does not answer after this long. Default 20 s. */
  connectMs?: number;
  /** Resolve a name to addresses. Default: the system resolver. */
  lookup?: (host: string) => Promise<readonly string[]>;
  /** Open the connection to the address that passed. Default: net.connect. */
  connect?: (host: string, port: number, ip: string) => Promise<net.Socket>;
  onEvent?: (e: EgressEvent) => void;
  /** Connections at once. Default 256. */
  maxConnections?: number;
  /** No bytes in either direction for this long closes the tunnel. Default 120 s. */
  idleMs?: number;
  /**
   * A proxy that blocks nothing a container could reach itself (agent workspaces keep the open internet and the local network, owner rulings 3 and 30 Nov): any name or address on any port, a name
   * resolved once and the checked address connected to. Never reachable: loopback, link-local (cloud metadata), unspecified, multicast and reserved addresses, and `refuse` (this machine's own addresses
   * and Docker's own networks, where other workspaces are). `allow` and `rule` are not read.
   */
  passThrough?: { refuse?: () => readonly Cidr[] | Promise<readonly Cidr[]>; allowLan?: boolean };
  /** Only these client addresses are served (the container the proxy is for); any other connection is closed at once. Absent: any. */
  allowFrom?: readonly string[];
  /**
   * Keys held at the edge (egress-secrets.ts). For a host an attached secret names, port 443 is answered by this proxy (a certificate of the edge's own authority, which the sandbox is told to trust),
   * the request is read, the placeholders in its headers are filled where the item allows, and it is sent on to the real host over TLS that is checked as usual. Every other host is tunnelled as before.
   */
  secrets?: SecretEdge;
  /** What records a filled request and its cost. Default: the sinks of this process (egress-ledger.ts, egress-meter.ts). A proxy run for another process sends them there. */
  records?: { use(e: KeyUseEntry): Promise<void>; spend: typeof recordSpend; pending(p: Pending): void };
}

export interface EgressProxy {
  /** Start listening. `127.0.0.1` and port 0 by default. */
  listen(port?: number, host?: string): Promise<{ port: number; host: string }>;
  close(): Promise<void>;
  stats(): { allowed: number; denied: number; open: number };
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
/** A body that came in pieces goes on in pieces. Without this a GET's body is sent with nothing saying where it ends, and the host reads it as a second request that no record names. */
function framed(req: http.IncomingMessage, headers: http.OutgoingHttpHeaders): void {
  if (req.headers["transfer-encoding"] !== undefined) headers["transfer-encoding"] = "chunked";
}
const DENIED_BODY = "Blocked by this Space's network policy.\n";

async function systemLookup(host: string): Promise<readonly string[]> {
  const r = await dns.lookup(host, { all: true, verbatim: true });
  return r.map((x) => x.address);
}
const connectWithin =
  (ms: number) =>
  (_h: string, port: number, ip: string): Promise<net.Socket> =>
    new Promise((resolve, reject) => {
      const s = net.connect({ host: ip, port });
      const t = setTimeout(() => {
        s.destroy();
        reject(new Error("timed out"));
      }, ms);
      s.once("connect", () => {
        clearTimeout(t);
        s.removeAllListeners("error");
        resolve(s);
      });
      s.once("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });

/** The networks of this machine, read at most every 30 s (an interface can come and go while the proxy runs). */
function cachedOwnNetworks(): () => readonly Cidr[] {
  let at = 0;
  let last: readonly Cidr[] = [];
  return () => {
    const now = Date.now();
    if (now - at > 30_000) {
      try {
        last = ownNetworks();
      } catch {
        /* keep the last answer */
      }
      at = now;
    }
    return last;
  };
}

export function createEgressProxy(o: EgressOptions): EgressProxy {
  const ports = new Set(o.ports ?? [443, 80]);
  const lookup = o.lookup ?? systemLookup;
  const use = o.records ? o.records.use.bind(o.records) : recordKeyUse;
  const spend = o.records ? o.records.spend.bind(o.records) : recordSpend;
  const watch = o.records ? o.records.pending.bind(o.records) : registerPending;
  const recorded = (): boolean => o.records !== undefined || keyUseRecorded();
  const connect = o.connect ?? connectWithin(o.connectMs ?? 20_000);
  const own = o.ownNetworks ?? cachedOwnNetworks();
  const maxConnections = o.maxConnections ?? 256;
  const idleMs = o.idleMs ?? 120_000;
  const allowList = (): readonly string[] => (typeof o.allow === "function" ? o.allow() : o.allow);
  const rule = (): EgressRule => {
    if (o.rule !== undefined) return typeof o.rule === "function" ? o.rule() : o.rule;
    return { egress: "list", allow: allowList() };
  };
  const sockets = new Set<Duplex>();
  let allowed = 0;
  let denied = 0;
  let open = 0;

  const note = (e: EgressEvent): void => {
    if (e.verdict === "allow") allowed++;
    else denied++;
    try {
      o.onEvent?.(e);
    } catch {
      /* an observer must not break the proxy */
    }
  };

  /** Check a target and resolve it. Returns the address to connect to, or the reason it was refused. */
  async function admit(
    host: string,
    port: number,
  ): Promise<{ ok: true; ip: string } | { ok: false; reason: EgressEvent["reason"] }> {
    if (o.passThrough) {
      let list: readonly Cidr[];
      try {
        list = await (o.passThrough.refuse?.() ?? []);
      } catch {
        return { ok: false, reason: "own_network" }; // the list of what to refuse could not be had: nothing is admitted
      }
      return admitPass(host, port, list, o.passThrough.allowLan !== false);
    }
    const r = rule();
    let ips: readonly string[];
    // the Space this turn belongs to, at exactly its own address and port (a turn on a person's computer reaches Vyre's tools there): reachable whatever the rest of the rule says
    if (r.space !== undefined && r.space === targetOf(host, port)) {
      if (net.isIP(host) !== 0) return { ok: true, ip: host };
      try {
        ips = await lookup(host);
      } catch {
        return { ok: false, reason: "no_address" };
      }
      return ips.length > 0 ? { ok: true, ip: ips[0] as string } : { ok: false, reason: "no_address" };
    }
    if (r.egress === "public") {
      if (!Number.isInteger(port) || port < 1 || port > 65535 || VYRE_PORTS.includes(port))
        return { ok: false, reason: "bad_port" };
      if (net.isIP(host) !== 0)
        ips = [host]; // a public address is as good as a public name; the checks below refuse every other kind
      else if (!/^[A-Za-z0-9.-]{1,253}$/.test(host) || !host.includes("."))
        return { ok: false, reason: "not_listed" }; // a single label (localhost, a LAN name) is never public
      else {
        try {
          ips = await lookup(host);
        } catch {
          return { ok: false, reason: "no_address" };
        }
      }
    } else {
      if (!ports.has(port)) return { ok: false, reason: "bad_port" };
      if (!hostAllowed(host, r.allow)) return { ok: false, reason: "not_listed" };
      try {
        ips = await lookup(host);
      } catch {
        return { ok: false, reason: "no_address" };
      }
    }
    if (ips.length === 0) return { ok: false, reason: "no_address" };
    // Every address must be public and off this machine's networks: a name that also points inside is refused whole, so a resolver cannot pick the private one at connect time.
    const nets = own();
    for (const ip of ips) {
      const why = addressRefusal(ip, nets);
      if (why) return { ok: false, reason: why };
    }
    return { ok: true, ip: ips[0] as string };
  }

  /** Pass-through admission: the address is checked, never the name. */
  async function admitPass(
    host: string,
    port: number,
    refuse: readonly Cidr[],
    allowLan: boolean,
  ): Promise<{ ok: true; ip: string } | { ok: false; reason: EgressEvent["reason"] }> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: "bad_port" };
    let ips: readonly string[];
    if (net.isIP(host) !== 0) ips = [host];
    else if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return { ok: false, reason: "not_listed" };
    else {
      try {
        ips = await lookup(host);
      } catch {
        return { ok: false, reason: "no_address" };
      }
    }
    if (ips.length === 0) return { ok: false, reason: "no_address" };
    for (const ip of ips) {
      const why = refusalOf(ip, refuse, { allowLan });
      if (why !== null) return { ok: false, reason: why };
    }
    return { ok: true, ip: ips[0] as string };
  }

  /** Remember a socket so close() can end it. `counted` ones are the connections a client holds open (a tunnel, a request in flight), which maxConnections limits. */
  function track(s: Duplex, counted: boolean): void {
    sockets.add(s);
    if (counted) open++;
    s.once("close", () => {
      sockets.delete(s);
      if (counted) open--;
    });
  }

  /** "host:port" of a CONNECT line: a name or an IPv4 address, or a bracketed IPv6 address ([2606:4700::1111]:443). No spaces, no path. */
  function parseAuthority(t: string): { host: string; port: number } | null {
    const m = /^([A-Za-z0-9.-]{1,253}|\[[0-9A-Fa-f:.]{2,45}\]):(\d{1,5})$/.exec(t);
    if (!m) return null;
    const port = Number(m[2]);
    const raw = m[1] as string;
    const host = raw.startsWith("[") ? raw.slice(1, -1) : raw;
    if (raw.startsWith("[") && net.isIPv6(host) === false) return null;
    return port >= 1 && port <= 65535 ? { host, port } : null;
  }

  const refuse = (socket: Duplex, status: number, text: string): void => {
    try {
      socket.end(
        `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${DENIED_BODY.length}\r\n\r\n${DENIED_BODY}`,
        () => socket.destroy(),
      );
    } catch {
      socket.destroy();
    } // answered at once and closed once written: a refused client never waits on a half-open tunnel
  };

  /** Nothing in a request handler may end the process: a request that goes wrong is answered or dropped. */
  const dropped = (res: http.ServerResponse): void => {
    try {
      if (!res.headersSent) res.writeHead(502, { connection: "close" }).end("The request could not be sent.\n");
      else res.destroy();
    } catch {
      res.destroy();
    }
  };
  // an upstream can send a status below 100, which cannot be written on; it is a bad answer from that host
  const statusOf = (r: http.IncomingMessage): number => (r.statusCode && r.statusCode >= 100 ? r.statusCode : 502);

  const plain = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    // Plain HTTP through a proxy arrives in absolute form: GET http://host/path.
    let url: URL;
    try {
      url = new URL(req.url ?? "");
    } catch {
      note({ verdict: "deny", host: "", port: 0, reason: "bad_request" });
      res
        .writeHead(400, { "content-type": "text/plain", connection: "close" })
        .end("This is a proxy: send absolute URLs.\n");
      return;
    }
    if (url.protocol !== "http:") {
      note({ verdict: "deny", host: url.hostname, port: Number(url.port || 0), reason: "bad_request" });
      res.writeHead(400, { connection: "close" }).end();
      return;
    }
    const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
    const port = Number(url.port || 80);
    const local = o.local?.();
    if (local && host === local.host && port === 80) {
      req.url = `${url.pathname}${url.search}`;
      if (!local.handle(req, res))
        res.writeHead(404, { "content-type": "text/plain", connection: "close" }).end("Not found.\n");
      return;
    }
    if (open >= maxConnections) {
      note({ verdict: "deny", host, port, reason: "busy" });
      res.writeHead(503, { connection: "close" }).end("Busy.\n");
      return;
    }
    const v = await admit(host, port);
    if (!v.ok) {
      note({ verdict: "deny", host, port, reason: v.reason });
      res.writeHead(403, { "content-type": "text/plain", connection: "close" }).end(DENIED_BODY);
      return;
    }
    // a key is never put into a request that crosses the network unprotected: the placeholder goes on as it is, and the attempt is recorded
    if (o.secrets)
      for (const itemId of o.secrets.mentioned(req.headers))
        note({ verdict: "allow", host, port, reason: "ok", secret: { itemId, action: "withheld" } });
    let upstream: net.Socket;
    try {
      upstream = await connect(host, port, v.ip);
    } catch {
      note({ verdict: "deny", host, port, reason: "unreachable" });
      res.writeHead(502, { connection: "close" }).end("Could not reach that host.\n");
      return;
    }
    note({ verdict: "allow", host, port, reason: "ok" });
    // the client left while the host was looked up or connected: "close" has fired already, so a place counted now would never be given back
    if (res.destroyed) return void upstream.destroy();
    track(upstream, false);
    open++;
    res.once("close", () => {
      open--;
    });
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, val] of Object.entries(req.headers))
      if (!HOP_BY_HOP.has(k.toLowerCase()) && val !== undefined) headers[k] = val;
    headers["host"] = url.host;
    headers["connection"] = "close";
    framed(req, headers);
    const out = http.request(
      { createConnection: () => upstream, method: req.method ?? "GET", path: `${url.pathname}${url.search}`, headers },
      (r) => {
        const rh: http.OutgoingHttpHeaders = {};
        for (const [k, val] of Object.entries(r.headers))
          if (!HOP_BY_HOP.has(k.toLowerCase()) && val !== undefined) rh[k] = val;
        res.writeHead(statusOf(r), rh);
        r.pipe(res);
      },
    );
    out.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { connection: "close" });
      res.end();
    });
    req.pipe(out);
  };
  const server = http.createServer((req, res) => {
    plain(req, res).catch(() => dropped(res));
  });
  server.on("connection", (sock) => {
    if (o.allowFrom && !o.allowFrom.includes((sock.remoteAddress ?? "").replace(/^::ffff:/, ""))) sock.destroy();
  });
  server.keepAliveTimeout = 1;
  server.headersTimeout = 15_000;

  // ---- hosts that hold a key: TLS answered here ----------------------------------------------------------------------------------------------------------

  const answered = new WeakMap<Duplex, { host: string; port: number; ip: string }>();
  /** Close a connection that has said nothing for the idle limit: the one place the proxy sets that timer. */
  function watchIdle(s: Duplex, onIdle: () => void): void {
    (s as net.Socket).setTimeout?.(idleMs, onIdle); // standard-ok: a bound on how long a client may stay silent, the proxy's own idle limit
  }

  const edgeServer = http.createServer((req, res) => {
    handleEdge(req, res).catch(() => dropped(res));
  });
  async function handleEdge(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const t = answered.get(req.socket);
    const edge = o.secrets;
    if (!t || !edge) {
      res.writeHead(500, { connection: "close" }).end();
      return;
    }
    const key = hostKey(t.host, t.port);
    const sni = (req.socket as tls.TLSSocket).servername;
    const refuseEdge = (status: number, text: string): void => {
      note({ verdict: "deny", host: t.host, port: t.port, reason: "bad_request" });
      res.writeHead(status, { "content-type": "text/plain", connection: "close" }).end(`${text}\n`);
    };
    // an upgrade (a websocket) cannot be carried by this path, and passing it on unread would pass the placeholder on unread too
    if (req.headers["upgrade"] !== undefined) {
      res.writeHead(501, { "content-type": "text/plain", connection: "close" }).end("Not supported here.\n");
      return;
    }
    // the name the client's TLS asked for is the name it asked to be connected to
    if (typeof sni === "string" && sni.toLowerCase() !== t.host.toLowerCase()) {
      refuseEdge(421, "The name in this connection is not the name it was made for.");
      return;
    }
    // the target is a path: an absolute URL here could be routed by the origin to another name, with the key in the header
    const target = req.url ?? "";
    if (!target.startsWith("/") && !(req.method === "OPTIONS" && target === "*")) {
      refuseEdge(400, "A request here names a path, not a full address.");
      return;
    }
    // the name in the request, the name asked for at CONNECT and the name the certificate was made for are one name, or nothing is filled
    const named = String(req.headers.host ?? "")
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/:443$/, "");
    if (named !== key) {
      refuseEdge(421, "The name in this request is not the name it was sent to.");
      return;
    }
    let path = target.split("?")[0] as string;
    if (edge.mentioned(req.headers).length > 0 || target.includes("vyre_ph_") || edge.wantsBody(key)) {
      // a request that carries a placeholder is matched on a path that cannot be read two ways, and cannot have its method changed
      const safe = safeTarget(target);
      if (safe === null) {
        refuseEdge(400, "That path cannot carry a key.");
        return;
      }
      path = safe;
      if (
        OVERRIDE_HEADERS.some((h) => req.headers[h] !== undefined) ||
        /[?&](_method|_httpmethod|http_method|method_override)=/i.test(target)
      ) {
        refuseEdge(400, "A method cannot be changed on a request that carries a key.");
        return;
      }
    }
    const f = edge.fill(key, req.headers, { method: req.method ?? "GET", path });
    const rq = { method: req.method ?? "GET", path };
    // a placeholder in a query parameter or a body field its item declared is filled the same way; any other place is left as it is
    const outTarget = edge.fillQuery(key, target, rq, f);
    let bodyBuf: Buffer | null = null;
    if (edge.wantsBody(key) && rq.method !== "GET" && rq.method !== "HEAD") {
      const chunks: Buffer[] = [];
      let n = 0;
      for await (const c of req) {
        n += (c as Buffer).length;
        if (n > MAX_FILLED_BODY) {
          refuseEdge(413, "A request to this host is too large to carry a key in its body.");
          return;
        }
        chunks.push(c as Buffer);
      }
      bodyBuf = Buffer.concat(chunks);
      if (/(^|[&"{,\s])"?(_method|_httpmethod|http_method|method_override)"?\s*[:=]/i.test(bodyBuf.toString("utf8"))) {
        refuseEdge(400, "A method cannot be changed on a request that carries a key.");
        return;
      }
      const changed = edge.fillBody(key, String(req.headers["content-type"] ?? ""), bodyBuf, rq, f);
      if (changed) bodyBuf = changed;
    }
    const said = (itemId: string, action: "filled" | "withheld" | "answer_withheld"): void => {
      // the record of a request that is not filled is not a gate: it is made and a failure to make it changes nothing
      if (action !== "filled")
        void use({ itemId, host: t.host, method: req.method ?? "GET", action }).catch(() => undefined); // standard-ok: only a filled request waits for its record
      note({
        verdict: "allow",
        host: t.host,
        port: t.port,
        reason: "ok",
        secret: { itemId, action, method: req.method ?? "GET", ...(f.prefix ? { path: f.prefix } : {}) },
      });
    };
    for (const itemId of f.withheld) said(itemId, "withheld");
    const filled = f.values.length > 0;
    // a sign-in file's own secret (modules/engine/signin-standin.ts) has no Vault item: the Vault recorded it when it filled the file
    const ledgered = f.filled.filter((id) => !id.startsWith("signin:"));
    // a key is not used while nothing records its use: no sink installed (egress-ledger.ts), no fill
    if (ledgered.length > 0 && !recorded()) {
      refuseEdge(503, "A key is not used while nothing records its use.");
      return;
    }
    // the use is a ledger entry before the key goes out: when it cannot be written, nothing is sent
    try {
      await Promise.all(
        ledgered.map((itemId) => use({ itemId, host: t.host, method: req.method ?? "GET", action: "filled" })),
      );
    } catch {
      refuseEdge(503, "A key is not used while its use cannot be recorded.");
      return;
    }
    for (const itemId of f.filled) said(itemId, "filled");
    // a request that carries a key is answered in plain whole bytes, so the answer can be read for the key
    if (filled && (req.headers["range"] !== undefined || req.headers["if-range"] !== undefined)) {
      for (const itemId of f.filled) said(itemId, "answer_withheld");
      refuseEdge(400, "A range cannot be asked of a request that carries a key.");
      return;
    }
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, val] of Object.entries(f.headers)) if (!HOP_BY_HOP.has(k.toLowerCase())) headers[k] = val;
    headers["host"] = key;
    headers["connection"] = "close";
    if (filled) headers["accept-encoding"] = "identity";
    if (bodyBuf) headers["content-length"] = String(bodyBuf.length);
    else framed(req, headers);
    let raw: net.Socket;
    try {
      raw = await connect(t.host, t.port, t.ip);
    } catch {
      note({ verdict: "deny", host: t.host, port: t.port, reason: "unreachable" });
      res.writeHead(502, { connection: "close" }).end("Could not reach that host.\n");
      return;
    }
    track(raw, false);
    // the real host's certificate is always checked, for its name, against the system's roots: no option and no environment switch turns that off
    const up = tls.connect({ socket: raw, servername: t.host, rejectUnauthorized: true });
    up.on("error", () => undefined);
    const guard = filled ? leakGuard(f.values) : null;
    const priced = filled ? PRICES[t.host] : undefined;
    // whose key and whose turn, read now: by the time the answer is over the command may have ended and the key been forgotten
    const paidBy = priced === undefined || f.filled[0] === undefined ? null : edge.detailsOf(f.filled[0]);
    const { asker, threadId, turnId } = edge.context;
    const turn = { ...(threadId ? { threadId } : {}), ...(turnId ? { turnId } : {}) };
    const pay = (entry: Parameters<typeof spend>[0]): void =>
      void spend({ ...entry, ...turn }).catch(() => {
        // the answer has gone; the failure is said in the proxy's own record, so it is not silent
        for (const itemId of f.filled)
          note({ verdict: "allow", host: t.host, port: t.port, reason: "ok", secret: { itemId, action: "spend_unrecorded" } });
      });
    let delivered = false;
    let replied = false;
    const failed = (): void => {
      if (!res.headersSent) res.writeHead(502, { connection: "close" });
      res.end();
    };
    const answer = (r: http.IncomingMessage): void => {
      replied = true;
      const rh: http.OutgoingHttpHeaders = {};
      for (const [k, val] of Object.entries(r.headers))
        if (!HOP_BY_HOP.has(k.toLowerCase()) && val !== undefined) rh[k] = val;
      // what a paid API cost: read from a request whose key was filled and that was answered, from a host the table names, never from anything the process says. The answer is read as it passes (the whole is
      // kept when it fits), so a long or streamed answer is read in full; the cost is taken when the answer is over, whether it was passed on, withheld or cut, since the money was spent in each.
      if (priced !== undefined && (r.statusCode ?? 0) >= 200 && (r.statusCode ?? 0) < 300) {
        const parts: Buffer[] = [];
        let size = 0;
        const look = scanner(priced);
        r.on("data", (c: Buffer) => {
          size += c.length;
          if (size <= METERED_BODY_LIMIT) parts.push(c);
          look.feed(c);
        });
        let counted = false;
        r.on("close", () => {
          if (counted) return;
          counted = true;
          const c = costOf(t.host, rq, r.statusCode ?? 0, r.headers, {
            whole: size <= METERED_BODY_LIMIT ? Buffer.concat(parts) : null,
            scanned: look.result(),
          });
          if (!c) {
            // a run that is not over: the proxy keeps watching it, with the same key, until it is, whether the process reads it again or not
            const kept = { whole: size <= METERED_BODY_LIMIT ? Buffer.concat(parts) : null, scanned: look.result() };
            const run = pendingRun(t.host, r.statusCode ?? 0, r.headers, kept);
            if (run !== null && f.filled[0] !== undefined && paidBy !== null)
              watch({
                host: t.host,
                id: run,
                itemId: f.filled[0],
                ...paidBy,
                ...(asker ? { asker } : {}),
                ...turn,
              });
            return;
          }
          if (c.unknown)
            for (const itemId of f.filled)
              note({
                verdict: "allow",
                host: t.host,
                port: t.port,
                reason: "ok",
                secret: { itemId, action: "metering_missed", bytes: c.bytes },
              });

          pay({
            tool: t.host,
            costMicros: c.micros,
            estimated: c.estimated,
            ...(c.unknown ? { unknown: true } : {}),
            ...(c.key ? { key: c.key } : {}),
          });
        });
      }
      const withhold = (why: string): void => {
        for (const itemId of f.filled) said(itemId, "answer_withheld");
        if (!res.headersSent)
          res.writeHead(502, { "content-type": "text/plain", connection: "close" }).end(`${why}\n`);
        else res.destroy();
        r.destroy();
      };
      if (guard) {
        const enc = String(r.headers["content-encoding"] ?? "identity").toLowerCase();
        if (enc !== "identity")
          return withhold("The host answered in a form that cannot be read, so the answer was withheld.");
        const text = [
          ...Object.keys(rh),
          ...Object.values(rh).flatMap((x) => (Array.isArray(x) ? x : [String(x)])),
        ].join("\n");
        if (guard.has(text)) return withhold("The host returned the key; the answer was withheld.");
      }
      res.writeHead(statusOf(r), rh);
      if (!guard) {
        r.pipe(res);
        return;
      }
      const g = guard.stream();
      g.on("error", () => withhold("The host returned the key; the answer was withheld."));
      r.pipe(g).pipe(res);
    };
    // the request is made only once the connection is secure: Node drops a request given to a connection that already has bytes waiting, and a first handshake is slow enough for the host's to be there
    up.once("secureConnect", () => {
      delivered = true;
      const out = https.request({ createConnection: () => up, method: req.method ?? "GET", path: outTarget, headers }, answer);
      out.on("error", failed);
      if (bodyBuf) out.end(bodyBuf);
      else req.pipe(out);
    });
    up.once("close", () => {
      if (!delivered) failed();
    });
    res.once("close", () => {
      // a paid call that reached its host and was cut before any answer: money may have been spent, and there is no figure to read
      if (delivered && !replied && priced?.spends?.(rq))
        pay({ tool: t.host, costMicros: 0, estimated: true, unknown: true });
      up.destroy();
    });
  }
  edgeServer.keepAliveTimeout = 5_000;
  edgeServer.headersTimeout = 15_000;

  function answerHere(
    clientSocket: Duplex,
    head: Buffer,
    target: { host: string; port: number },
    ip: string,
    edge: SecretEdge,
  ): void {
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) clientSocket.unshift(head);
    let secure: tls.TLSSocket;
    try {
      secure = new tls.TLSSocket(clientSocket as net.Socket, {
        isServer: true,
        secureContext: edge.ca.contextFor(target.host),
        ALPNProtocols: ["http/1.1"],
      });
    } catch {
      clientSocket.destroy();
      return;
    }
    answered.set(secure, { host: target.host, port: target.port, ip });
    track(secure, false);
    secure.on("error", () => secure.destroy());
    watchIdle(secure, () => secure.destroy());
    edgeServer.emit("connection", secure);
  }

  server.on("connect", async (req, clientSocket: Duplex, head: Buffer) => {
    track(clientSocket, true);
    clientSocket.on("error", () => clientSocket.destroy());
    const target = parseAuthority(req.url ?? "");
    if (!target) {
      note({ verdict: "deny", host: "", port: 0, reason: "bad_request" });
      refuse(clientSocket, 400, "Bad Request");
      return;
    }
    if (open > maxConnections) {
      note({ verdict: "deny", ...target, reason: "busy" });
      refuse(clientSocket, 503, "Service Unavailable");
      return;
    } // this tunnel is already counted
    const v = await admit(target.host, target.port);
    if (!v.ok) {
      note({ verdict: "deny", ...target, reason: v.reason });
      refuse(clientSocket, 403, "Forbidden");
      return;
    }
    let upstream: net.Socket;
    try {
      upstream = await connect(target.host, target.port, v.ip);
    } catch {
      note({ verdict: "deny", ...target, reason: "unreachable" });
      refuse(clientSocket, 502, "Bad Gateway");
      return;
    }
    note({ verdict: "allow", ...target, reason: "ok" });
    if (o.secrets && net.isIP(target.host) === 0 && o.secrets.holdsHost(hostKey(target.host, target.port))) {
      // a host that holds a key: answered here, so the request can be read and the key put in. The connection made above is not needed: each request opens its own, to the address that was checked.
      upstream.destroy();
      answerHere(clientSocket, head, target, v.ip, o.secrets);
      return;
    }
    track(upstream, false);
    upstream.on("error", () => clientSocket.destroy());
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
    for (const s of [clientSocket, upstream] as net.Socket[]) {
      watchIdle(s, () => {
        clientSocket.destroy();
        upstream.destroy();
      });
    }
  });

  server.on("clientError", (_e, socket) => {
    note({ verdict: "deny", host: "", port: 0, reason: "bad_request" });
    try {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    } catch {
      socket.destroy();
    }
  });

  return {
    listen: (port = 0, host = "127.0.0.1") =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          const a = server.address() as net.AddressInfo;
          resolve({ port: a.port, host: a.address });
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        edgeServer.close();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
    stats: () => ({ allowed, denied, open }),
  };
}
