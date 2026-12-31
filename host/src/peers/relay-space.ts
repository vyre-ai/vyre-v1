// A Space on Vyre's relay, reached from the daemon (#935 side finding, #941): a name such as larkin.vyre.run answers only a small shell page; every request and every live socket rides the box's channel,
// sealed to the box key. The device-link (compute/device-link.ts) and the engine it starts dial the Space's address with a plain WebSocket and plain HTTP, which on a relay name reach the edge and get that page
// back. This module gives them an address that works: a loopback server on this computer that carries each request and each WebSocket over the channel (peers/link.ts), so the caller uses it as the Space's
// own address and changes nothing else. The key is the one the box signed in the name's info.json, checked against the route (the same check as relay/client/attest.js, which host may not import).
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { base32 } from "../seams/relay.ts";
import { acceptPeer } from "../ws.ts";
import { guardRequest, guardUpgrade } from "../daemon/safe-request.ts";
import { openPeerChannel } from "./link.ts";
import type { PeerChannel, PeerTarget } from "./link.ts";

/** The statement a box signs: `vyre-box-key-v1\n<route>\n<box key, base64url>`. */
export const BOX_KEY_TAG = "vyre-box-key-v1";
const BOX_RE = /^[A-Za-z0-9_-]{43}$/;
const fromB64u = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64url"));

/** The box key a name's info.json attests (checked against its route), or null when there is none or it does not check out. */
export async function attestedBoxKey(info: unknown): Promise<string | null> {
  const i = info as { route?: unknown; boxKey?: { box?: unknown; pub?: unknown; sig?: unknown } | null } | null;
  const k = i?.boxKey;
  const route = typeof i?.route === "string" ? i.route : "";
  if (!k || !route || typeof k.box !== "string" || typeof k.pub !== "string" || typeof k.sig !== "string") return null;
  if (!BOX_RE.test(k.box)) return null;
  try {
    const pub = fromB64u(k.pub);
    const sig = fromB64u(k.sig);
    if (pub.length !== 32 || sig.length !== 64) return null;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", pub));
    if (base32(hash).slice(0, 26) !== route) return null;
    const key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    const ok = await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      sig,
      new TextEncoder().encode(`${BOX_KEY_TAG}\n${route}\n${k.box}`),
    );
    return ok ? k.box : null;
  } catch {
    return null;
  }
}

/** Where a relay Space answers, from its address's info.json; null when the address is not a relay name (or says nothing a device can trust). */
export async function relaySpaceOf(
  address: string,
  o: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<PeerTarget | null> {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || /^(localhost|127\.|\[::1\])/.test(u.hostname)) return null;
  try {
    const r = await (o.fetch ?? fetch)(`${u.origin}/__vyre/info.json`, {
      signal: AbortSignal.timeout(o.timeoutMs ?? 8_000),
      headers: { accept: "application/json" },
    });
    if (!r.ok) return null;
    const info = (await r.json()) as { relay?: unknown; route?: unknown };
    const box = await attestedBoxKey(info);
    if (box === null || typeof info.relay !== "string" || typeof info.route !== "string") return null;
    return { relay: info.relay, route: info.route, box: fromB64u(box) };
  } catch {
    return null;
  }
}

const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]);
const MAX_BODY = 64 * 1024 * 1024;

/**
 * The address the proxy listens on. A turn's engine runs in a sandbox that cannot reach this computer's loopback at all (it reaches Vyre's tools only through the sandbox's wall, which admits the one address
 * the turn's network rule names, sandbox/src/egress.ts `space`), so a loopback proxy would be unreachable for exactly the calls it exists for. The proxy therefore listens on this computer's own private-network
 * address when it has one (and on loopback when it has none, or when a test says so). Every request still carries its own session token, as it would to the Space directly.
 */
export function proxyHost(): string {
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list ?? [])
      if (a.family === "IPv4" && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
        return a.address;
  return "127.0.0.1";
}

export interface RelaySpaceProxy {
  /** The loopback address that stands for the Space: use it wherever the Space's own address was used. */
  origin: string;
  stop(): void;
}

/** A loopback server carrying requests and WebSockets to the Space over the channel. The channel is opened when first needed and again after a drop. */
export async function serveRelaySpace(
  target: PeerTarget,
  o: { WebSocket?: typeof WebSocket; log?: (line: string) => void; host?: string } = {},
): Promise<RelaySpaceProxy> {
  let chan: Promise<PeerChannel> | null = null;
  let stopped = false;
  const channel = (): Promise<PeerChannel> => {
    if (stopped) return Promise.reject(new Error("stopped"));
    if (chan) {
      return chan.then((c) => {
        if (!c.closed) return c;
        chan = null;
        return channel();
      });
    }
    const made = openPeerChannel(target, o.WebSocket ? { WebSocket: o.WebSocket } : {});
    chan = made;
    made.catch(() => {
      if (chan === made) chan = null;
    });
    return made;
  };
  const headersOf = (req: http.IncomingMessage): Record<string, string> => {
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP.has(k) || k === "host") continue;
      h[k] = Array.isArray(v) ? v.join(", ") : v;
    }
    return h;
  };

  const failed = (where: string, e: unknown): void => o.log?.(`relay proxy ${where}: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
  const server = http.createServer(guardRequest((req, res) => {
    const ctl = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) ctl.abort();
    });
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("error", () => ctl.abort());
    req.on("end", () => {
      void (async () => {
        let sent = false;
        try {
          const ch = await channel();
          let drained: Promise<void> = Promise.resolve();
          await ch.request({
            method: req.method ?? "GET",
            path: req.url ?? "/",
            headers: headersOf(req),
            body: Buffer.concat(chunks),
            signal: ctl.signal,
            timeoutMs: 24 * 60 * 60_000,
            onHead: (h) => {
              const out: Record<string, string> = {};
              for (const [k, v] of Object.entries(h.headers)) if (!HOP.has(k)) out[k] = v;
              res.writeHead(h.status, out);
              sent = true;
            },
            sink: async (c) => {
              await drained;
              if (!res.write(c)) drained = new Promise((r) => res.once("drain", () => r()));
            },
          });
          res.end();
        } catch (e) {
          if (!sent && !res.headersSent) {
            res.writeHead(502, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                error: { code: "network.unreachable", message: "This computer could not reach the Space." },
              }),
            );
          } else res.destroy();
          o.log?.(`relay proxy: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
        }
      })();
    });
  }, failed));
  server.on("upgrade", guardUpgrade((req: http.IncomingMessage, sock: Duplex, head: Buffer) => {
    const peer = acceptPeer(req, sock, head, 1 << 20);
    if (!peer) return;
    const kept: Array<{ data: Buffer; binary: boolean }> = [];
    let up: ReturnType<PeerChannel["socket"]> | null = null;
    let open = false;
    peer.onMessage((data, binary) => {
      if (open && up) {
        try {
          up.send(binary ? new Uint8Array(data) : data.toString("utf8"));
        } catch {
          peer.close();
        }
      } else kept.push({ data, binary });
    });
    peer.onClose(() => up?.close());
    void channel().then(
      (ch) => {
        const h: Record<string, string> = {};
        const a = req.headers["authorization"];
        if (typeof a === "string") h["authorization"] = a;
        up = ch.socket(req.url ?? "/", h);
        up.onOpen(() => {
          open = true;
          for (const m of kept.splice(0)) up!.send(m.binary ? new Uint8Array(m.data) : m.data.toString("utf8"));
        });
        up.onMessage((d) => {
          peer.send(d);
        });
        up.onClose(() => peer.close());
      },
      () => peer.close(),
    );
  }, failed));
  const host = o.host ?? proxyHost();
  await new Promise<void>((r) => server.listen(0, host, r));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://${host}:${port}`,
    stop() {
      if (stopped) return;
      stopped = true;
      void chan?.then(
        (c) => c.close(),
        () => undefined,
      );
      server.closeAllConnections?.();
      server.close();
    },
  };
}
