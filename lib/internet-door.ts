// The one door out for an agent computer while a Space has its own "Internet address" (a proxy the admin pasted). The boxes have no route to the internet; they reach this forwarder and
// nothing else, and it hands every request to that one proxy. There is no direct connection anywhere in this file: when the proxy does not answer, the request fails and says so.
// The proxy's login is added here and never travels to a box. The proxy must be at a public address, looked up at each connection and connected to by the address that was checked.
import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { normalizedHost, refusesAddress } from "./address-guard.ts";

/** What a box is told about the door: Chrome and the shell's programs read these. A program that ignores them has no network, so nothing goes out another way. */
export function doorEnv(door: string | null): string[] {
  if (!door) return [];
  return [
    `HTTP_PROXY=${door}`,
    `HTTPS_PROXY=${door}`,
    `http_proxy=${door}`,
    `https_proxy=${door}`,
    "NO_PROXY=vyre-host,localhost,127.0.0.1",
    "no_proxy=vyre-host,localhost,127.0.0.1",
    "NODE_USE_ENV_PROXY=1",
  ];
}

// what the host gives the "Internet address" setting (host/src/daemon/internet-host.ts binds it)
export interface InternetPort {
  /** The row or its login changed: cut what is open and make running workspaces again under the new rule. */
  changed(): Promise<void>;
  /** Go out through the saved address once and report the address the world sees. */
  test(): Promise<{ ok: boolean; outside?: string; line: string }>;
  /** Why the last connection through the saved address failed, or null. */
  problem(): string | null;
  /** Stop every workspace still running outside the address; how many would not stop. */
  enforce?(): Promise<number>;
}
export const INTERNET_ROW_SQL = "SELECT scheme, host, port, has_login, item_id, handle, value_sha FROM computers_internet WHERE id = 'space'";

export interface InternetProxy {
  scheme: "http" | "socks5";
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export const DOOR_DOWN = "Your internet address is not answering";
export const DOOR_LOGIN = "Your internet address refused the login";
export const DOOR_NO_PAGE = "Your internet address could not open that page";
export const DOOR_PRIVATE = "Private addresses are not reachable through your internet address";

/** What an admin pasted: "host:port", "http://host:port", "socks5://host:port", with or without "user:pass@", or the "host:port:user:pass" shape proxy sellers hand out. */
export function parseInternetAddress(text: string): { proxy: InternetProxy } | { why: string } {
  const bad = { why: "Paste the address as host:port, for example http://gate.example.com:8000" };
  let s = String(text ?? "").trim();
  const sold = /^([^:/@\s]+):(\d+):([^:@\s]+):([^\s]+)$/.exec(s);
  if (sold) s = `http://${encodeURIComponent(sold[3]!)}:${encodeURIComponent(sold[4]!)}@${sold[1]}:${sold[2]}`;
  if (!/^[a-z0-9+.-]+:\/\//i.test(s)) s = `http://${s}`;
  const m = /^([a-z0-9+.-]+):\/\/(.*)$/i.exec(s);
  const kind = m![1]!.toLowerCase();
  const scheme = kind === "http" ? "http" : kind === "socks5" || kind === "socks5h" ? "socks5" : null;
  if (!scheme) return { why: "The address must start with http:// or socks5://" };
  let u: URL;
  try {
    // parsed as http so the host and login follow one set of rules for both kinds
    u = new URL(`http://${m![2]}`);
  } catch {
    return bad;
  }
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash || !u.hostname) return bad;
  // URL drops a port of 80, so read it from the text
  const port = Number(/:(\d+)\/?$/.exec(m![2]!)?.[1] ?? NaN);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return bad;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (privateTarget(host)) return { why: "That address is on this server or a private network. Use the address your proxy seller gave you." };
  let username: string, password: string;
  try {
    username = decodeURIComponent(u.username);
    password = decodeURIComponent(u.password);
  } catch {
    return bad;
  }
  if (Buffer.byteLength(username) > 255 || Buffer.byteLength(password) > 255) return { why: "The login is too long." };
  return { proxy: { scheme, host, port, ...(username ? { username, password } : {}) } };
}

/** A target no box may ask for: a literal private or reserved address, or a name that stands for this computer or its network. Other names are looked up at the proxy's end, which cannot see ours. */
export function privateTarget(raw: string): boolean {
  const host = normalizedHost(raw.replace(/^\[|\]$/g, "")).replace(/\.+$/, "");
  if (net.isIP(host)) return refusesAddress(host);
  if (!host.includes(".")) return true;
  // digits in other shapes (127.1, 0x7f.0.0.1) are read as addresses by some resolvers
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i.test(host)) return true;
  return /(^|\.)(localhost|local|internal|localdomain|home\.arpa|vyre-host)$/i.test(host);
}

export interface DoorOptions {
  /** The saved address with its login, or null when none is set. Read for every connection, so a change applies at once. */
  proxy: () => Promise<InternetProxy | null>;
  /** True after a connection through the proxy worked, the plain line after one failed. */
  onState?: (problem: string | null) => void;
  resolve?: (host: string) => Promise<string[]>;
  /** May the forwarder connect to the proxy at this address. Public addresses only; a test passes its own. */
  allowed?: (ip: string) => boolean;
  timeoutMs?: number;
}

export interface Door {
  /** Not listening yet: the host listens where the boxes can reach it. */
  server: http.Server;
  /** Cut every open connection, after the address changed. */
  drop(): void;
  close(): Promise<void>;
}

class DoorError extends Error {}

/** Read until `enough` says how many bytes the answer is, then hand back exactly those and leave the rest on the socket. */
function readExactly(socket: net.Socket, enough: (got: Buffer) => number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0);
    const done = (e?: Error): void => {
      socket.off("data", onData);
      socket.off("error", done);
      socket.off("close", onClose);
      if (e) reject(e);
    };
    const onClose = (): void => done(new DoorError(DOOR_DOWN));
    const onData = (chunk: Buffer): void => {
      got = Buffer.concat([got, chunk]);
      const n = enough(got);
      if (n < 0 || got.length < n) {
        if (got.length > 16384) done(new DoorError(DOOR_DOWN));
        return;
      }
      done();
      socket.pause();
      if (got.length > n) socket.unshift(got.subarray(n));
      resolve(got.subarray(0, n));
    };
    socket.on("data", onData);
    socket.on("error", done);
    socket.on("close", onClose);
    socket.resume();
  });
}

const basic = (p: InternetProxy): string => `Basic ${Buffer.from(`${p.username}:${p.password ?? ""}`).toString("base64")}`;

/** Ask the proxy on an open socket for a tunnel to host:port. */
async function openTunnel(socket: net.Socket, p: InternetProxy, host: string, port: number): Promise<void> {
  if (p.scheme === "http") {
    const at = host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
    socket.write(`CONNECT ${at} HTTP/1.1\r\nHost: ${at}\r\n${p.username ? `Proxy-Authorization: ${basic(p)}\r\n` : ""}\r\n`);
    const head = await readExactly(socket, (b) => {
      const i = b.indexOf("\r\n\r\n");
      return i < 0 ? -1 : i + 4;
    });
    const status = Number(/^HTTP\/1\.\d (\d{3})/.exec(head.toString("latin1"))?.[1]);
    if (status === 407 || status === 401) throw new DoorError(DOOR_LOGIN);
    if (status < 200 || status > 299) throw new DoorError(status ? DOOR_NO_PAGE : DOOR_DOWN);
    return;
  }
  socket.write(Buffer.from(p.username ? [5, 1, 2] : [5, 1, 0]));
  const hello = await readExactly(socket, () => 2);
  if (hello[0] !== 5) throw new DoorError(DOOR_DOWN);
  if (hello[1] !== (p.username ? 2 : 0)) throw new DoorError(DOOR_LOGIN);
  if (p.username) {
    const u = Buffer.from(p.username);
    const pw = Buffer.from(p.password ?? "");
    socket.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([pw.length]), pw]));
    const auth = await readExactly(socket, () => 2);
    if (auth[1] !== 0) throw new DoorError(DOOR_LOGIN);
  }
  // the name goes to the proxy as it is (socks5h): nothing is looked up on this server
  const name = Buffer.from(host);
  if (name.length > 255) throw new DoorError(DOOR_NO_PAGE);
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]));
  const reply = await readExactly(socket, (b) => {
    if (b.length < 5) return -1;
    return b[3] === 1 ? 10 : b[3] === 4 ? 22 : 7 + b[4]!;
  });
  if (reply[1] !== 0) throw new DoorError(DOOR_NO_PAGE);
}

const HOP = new Set(["connection", "proxy-connection", "proxy-authorization", "proxy-authenticate", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"]);
const passOn = (h: http.IncomingHttpHeaders): http.OutgoingHttpHeaders => {
  const named = new Set(String(h.connection ?? "").toLowerCase().split(",").map((x) => x.trim()));
  return Object.fromEntries(Object.entries(h).filter(([k]) => !HOP.has(k) && !named.has(k)));
};

export function createInternetDoor(opts: DoorOptions): Door {
  const resolve = opts.resolve ?? (async (h: string) => (await dns.lookup(h, { all: true })).map((r) => r.address));
  const allowed = opts.allowed ?? ((ip: string) => !refusesAddress(ip));
  const wait = opts.timeoutMs ?? 20_000;
  const open = new Set<Duplex>();
  const keep = <S extends Duplex>(s: S): S => {
    open.add(s);
    s.once("close", () => open.delete(s));
    return s;
  };
  const tell = (problem: string | null): void => opts.onState?.(problem);

  async function reach(): Promise<{ proxy: InternetProxy; socket: net.Socket }> {
    const proxy = await opts.proxy();
    if (!proxy) throw new DoorError(DOOR_DOWN);
    const ips = net.isIP(proxy.host) ? [proxy.host] : await resolve(proxy.host).catch(() => []);
    // one refused address refuses the name: an answer that changes between lookups reaches nothing inside
    if (!ips.length || !ips.every(allowed)) throw new DoorError(DOOR_DOWN);
    // an idle limit on the socket itself, until the tunnel is open
    const socket = keep(net.connect({ host: ips[0]!, port: proxy.port, timeout: wait }));
    socket.on("error", () => {});
    await new Promise<void>((ok, no) => {
      socket.once("connect", () => ok());
      socket.once("close", () => no(new DoorError(DOOR_DOWN)));
      socket.once("timeout", () => socket.destroy());
    });
    return { proxy, socket };
  }

  async function tunnelled(host: string, port: number): Promise<net.Socket> {
    const { proxy, socket } = await reach();
    try {
      await openTunnel(socket, proxy, host, port);
    } catch (e) {
      socket.destroy();
      throw e;
    }
    // an open tunnel may sit quiet
    socket.removeAllListeners("timeout");
    return socket;
  }

  const lineOf = (e: unknown): string => (e instanceof DoorError ? e.message : DOOR_DOWN);
  const failed = (e: unknown): string => {
    const line = lineOf(e);
    if (line !== DOOR_NO_PAGE) tell(line);
    return line;
  };

  const server = http.createServer();
  server.maxConnections = 512;
  server.on("connection", (s) => {
    keep(s);
    s.on("error", () => {});
  });

  server.on("connect", (req: http.IncomingMessage, client: Duplex, head: Buffer) => {
    const refuse = (status: number, line: string): void => {
      client.end(`HTTP/1.1 ${status} ${line}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(line)}\r\nConnection: close\r\n\r\n${line}`);
    };
    const m = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+):(\d{1,5})$/.exec(req.url ?? "");
    const port = Number(m?.[2]);
    if (!m || port < 1 || port > 65535) return refuse(400, "Bad address");
    const host = m[1]!.replace(/^\[|\]$/g, "");
    if (privateTarget(host)) return refuse(403, DOOR_PRIVATE);
    tunnelled(host, port).then(
      (up) => {
        tell(null);
        if (client.destroyed) return void up.destroy();
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
        up.once("close", () => client.destroy());
        client.once("close", () => up.destroy());
      },
      (e) => refuse(502, failed(e)),
    );
  });

  server.on("request", (req: http.IncomingMessage, res: http.ServerResponse) => {
    const say = (status: number, line: string): void => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { "content-type": "text/plain", connection: "close" });
      res.end(line);
    };
    let u: URL;
    try {
      u = new URL(req.url ?? "");
    } catch {
      return say(400, "Bad address");
    }
    if (u.protocol !== "http:") return say(400, "Bad address");
    // they ask whoever answers to repeat the request back
    if (/^(trace|track)$/i.test(req.method ?? "")) return say(405, "Not allowed");
    if (privateTarget(u.hostname)) return say(403, DOOR_PRIVATE);
    const port = Number(u.port || 80);
    (async () => {
      // always a tunnel, for a plain page too: the login is said to the proxy once and is in no request whose answer reaches the box
      const socket = await tunnelled(u.hostname.replace(/^\[|\]$/g, ""), port);
      // a plain page that goes quiet is cut
      socket.once("timeout", () => socket.destroy());
      socket.resume();
      const headers = passOn(req.headers);
      headers.host = u.host;
      if (req.headers["transfer-encoding"]) headers["transfer-encoding"] = "chunked";
      const out = http.request({ method: req.method, path: `${u.pathname}${u.search}`, headers: { ...headers, connection: "close" }, createConnection: () => socket });
      out.on("response", (answer) => {
        tell(null);
        res.writeHead(answer.statusCode ?? 502, passOn(answer.headers));
        answer.pipe(res);
      });
      out.on("error", (e) => say(502, failed(e)));
      res.once("close", () => socket.destroy());
      req.pipe(out);
    })().catch((e) => say(502, failed(e)));
  });

  const drop = (): void => {
    for (const s of open) s.destroy();
  };
  return {
    server,
    drop,
    close: () =>
      new Promise<void>((done) => {
        drop();
        server.close(() => done());
      }),
  };
}
