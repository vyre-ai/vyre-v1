// The live socket (ARCH 5.9): one WebSocket per device per Space, authenticated by the device session. RFC 6455 on node:http, no dependency: text frames, ping/pong, close, fragmentation, a size cap.
// Frames are JSON `{t, ...}`; they carry `tr` (the trace text of ARCH 4.9) so a call made over the socket has one trace id from the client to the log row.
//   hello      client opens with its cursor; the hub answers hello_ok and replays every numbered event after the cursor (replay is what failover to another endpoint relies on)
//   hb         both ways every 15 s with the head seq; a peer silent for 40 s is dropped
//   ev         server to client, numbered by event seq, with the event's trace id; the client acks cumulatively (`ack`) and the hub keeps what is not acked
//   call/res   one capability call over the socket (the low-latency `op` path), through invoke with the frame's trace
//   pull_hint  the head moved
//   purge      a revoke or an epoch bump (ARCH 5.7): `{t:"purge", epoch}` then the socket closes (4003 for one device, 4004 for a person). sync's setLiveHub takes this hub: purge(person, epoch), purgeDevice(person, device, epoch)
// A second connection from the same device replaces the first (close code 4000): one socket per device.
import http from "node:http";
import type net from "node:net";
import crypto from "node:crypto";
import type { Duplex } from "node:stream";
import { tickFor } from "./tick.ts";
import { errorLine, guardUpgrade } from "./daemon/safe-request.ts";
import { contained, onSocketFault } from "./socket-fault.ts";
import type { EventEnvelope } from "../../packages/contracts/src/envelope.ts";
import { HostError } from "./invoke.ts";
import type { CtxSeed, Invoke } from "./invoke.ts";
import { createTracer, formatTr, parseTr } from "./trace/index.ts";
import type { SpanSink } from "./trace/index.ts";
import type { LogSink } from "./logsink/index.ts";
import { requestTargetOk, safeUrl } from "./safe-url.ts";
import { wholeJson } from "../../lib/whole-text.ts";
import { MAX_WEB_TABS } from "../../sync/src/live/index.ts";

/** Events that move nothing a screen shows. Telling screens about them made every idle screen read everything again. */

export { MAX_WEB_TABS };

export const HEARTBEAT_MS = 15_000;
export const HEARTBEAT_DEAD_MS = 40_000;
const deviceClassOf = (url: string | undefined): "desktop" | "phone" | "web" => {
  const v = safeUrl(url, "http://live").searchParams.get("deviceClass");
  return v === "phone" || v === "web" ? v : "desktop";
};
export const MAX_FRAME_BYTES = 1 << 20;
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// ---- RFC 6455 framing ----

export function encodeFrame(opcode: number, payload: Uint8Array): Buffer {
  const n = payload.length;
  const head =
    n < 126
      ? Buffer.from([0x80 | opcode, n])
      : n < 65536
        ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
        : (() => {
            const b = Buffer.alloc(10);
            b[0] = 0x80 | opcode;
            b[1] = 127;
            b.writeBigUInt64BE(BigInt(n), 2);
            return b;
          })();
  return Buffer.concat([head, payload]);
}

export interface WsMessage {
  opcode: number;
  data: Buffer;
}
/** Incremental frame reader: feed bytes, get whole messages (fragments joined). `error` is set when the peer broke the rules or sent too much. */
export class FrameReader {
  private buf: Buffer = Buffer.alloc(0);
  private parts: Buffer[] = [];
  private firstOpcode = 0;
  error: { code: number; why: string } | null = null;
  private max: number;
  constructor(max: number = MAX_FRAME_BYTES) {
    this.max = max;
  }

  push(chunk: Buffer): WsMessage[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: WsMessage[] = [];
    while (!this.error) {
      const b = this.buf;
      if (b.length < 2) break;
      const b0 = b[0]!,
        b1 = b[1]!;
      const fin = (b0 & 0x80) !== 0,
        opcode = b0 & 0x0f,
        masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f,
        off = 2;
      if (len === 126) {
        if (b.length < 4) break;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) break;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.max)) {
          this.error = { code: 1009, why: "frame too big" };
          break;
        }
        len = Number(big);
        off = 10;
      }
      if (len > this.max) {
        this.error = { code: 1009, why: "frame too big" };
        break;
      }
      if (!masked) {
        this.error = { code: 1002, why: "client frames are masked" };
        break;
      }
      if (b.length < off + 4 + len) break;
      const mask = b.subarray(off, off + 4);
      const data = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ mask[i & 3]!;
      this.buf = b.subarray(off + 4 + len);
      if (opcode >= 0x8) {
        if (!fin || len > 125) {
          this.error = { code: 1002, why: "bad control frame" };
          break;
        }
        out.push({ opcode, data });
        continue;
      }
      if (opcode !== 0) {
        this.firstOpcode = opcode;
        this.parts = [];
      } else if (!this.parts.length && !this.firstOpcode) {
        this.error = { code: 1002, why: "stray continuation" };
        break;
      }
      this.parts.push(data);
      if (this.parts.reduce((n, p) => n + p.length, 0) > this.max) {
        this.error = { code: 1009, why: "message too big" };
        break;
      }
      if (fin) {
        out.push({ opcode: this.firstOpcode, data: Buffer.concat(this.parts) });
        this.parts = [];
        this.firstOpcode = 0;
      }
    }
    return out;
  }
}

/** A peer that is this far behind has frames dropped, not queued. */
const PEER_BACKLOG = 2 * 1024 * 1024;

/** A WebSocket peer on a socket node:http handed over: messages in, messages out, close. */
export interface Peer {
  send(data: string | Uint8Array): boolean;
  close(code?: number): void;
  onMessage(f: (data: Buffer, binary: boolean) => void): void;
  onClose(f: () => void): void;
  readonly open: boolean;
  /** Send a ping frame (a browser answers it with a pong by itself). */
  ping?(): void;
  /** When anything last came from the other end (a message, a pong, a ping). */
  heardAt?(): number;
}

/** The server half of RFC 6455 on a socket node:http has already handed over: masked frames in (fragments joined), unmasked out, ping answered. */
export function acceptPeer(req: http.IncomingMessage, socket: Duplex, head: Buffer, max: number): Peer | null {
  const key = req.headers["sec-websocket-key"];
  if (
    String(req.headers["upgrade"]).toLowerCase() !== "websocket" ||
    typeof key !== "string" ||
    req.headers["sec-websocket-version"] !== "13"
  ) {
    socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
    return null;
  }
  (socket as unknown as { setNoDelay?: (b: boolean) => void }).setNoDelay?.(true);
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${crypto
      .createHash("sha1")
      .update(key + GUID)
      .digest("base64")}\r\n\r\n`,
  );
  const reader = new FrameReader(max);
  let message: (data: Buffer, binary: boolean) => void = () => undefined;
  let gone: () => void = () => undefined;
  let open = true;
  let heard = Date.now();
  const shut = (code: number): void => {
    if (!open) return;
    open = false;
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code, 0);
    try {
      socket.end(encodeFrame(0x8, body));
    } catch {
      /* already gone */
    }
    contained(gone);
  };
  const read = (chunk: Buffer): void => {
    heard = Date.now();
    for (const m of reader.push(chunk)) {
      if (!open) return;
      if (m.opcode === 0x1 || m.opcode === 0x2) message(m.data, m.opcode === 0x2);
      else if (m.opcode === 0x9) {
        try {
          socket.write(encodeFrame(0xa, m.data));
        } catch {
          /* closing */
        }
      } else if (m.opcode === 0x8) {
        shut(1000);
        return;
      }
    }
    if (reader.error) shut(reader.error.code);
  };
  // a message that makes the code behind it throw closes this connection, and only this one
  const feed = (chunk: Buffer): void => {
    if (!contained(() => read(chunk))) shut(1011);
  };
  socket.on("data", feed);
  socket.on("close", () => {
    if (open) {
      open = false;
      contained(gone);
    }
  });
  socket.on("error", () => {
    if (open) {
      open = false;
      contained(gone);
    }
  });
  if (head.length > 0) feed(head);
  return {
    get open() {
      return open;
    },
    send(data) {
      if (!open) return false;
      if ((socket as unknown as { writableLength?: number }).writableLength! > PEER_BACKLOG) return false; // a viewer that is behind sees fewer frames, never old ones
      try {
        socket.write(
          encodeFrame(typeof data === "string" ? 0x1 : 0x2, typeof data === "string" ? Buffer.from(data) : data),
        );
        return true;
      } catch {
        return false;
      }
    },
    close: shut,
    onMessage(f) {
      message = f;
    },
    onClose(f) {
      gone = f;
    },
    ping() {
      if (open) {
        try {
          socket.write(encodeFrame(0x9, Buffer.alloc(0)));
        } catch {
          /* closing */
        }
      }
    },
    heardAt: () => heard,
  };
}

// ---- the hub ----

/** Sync's live hub as this socket needs it (sync/src/live LiveHub): the transport it is handed, and what it is told. Declared here so the host layer takes no import from sync. */
export interface SyncTransport {
  send(frame: unknown): void;
  close(reason?: string): void;
  onFrame(cb: (frame: unknown) => void): void;
  onClose(cb: (reason: string) => void): void;
}
export interface SyncHubPort {
  accept(
    t: SyncTransport,
    who: { person: string; device: string; deviceClass: "desktop" | "phone" | "web" },
  ): { close(reason?: string): void };
  /** The log committed: sessions flush what they owe. */
  commit(): void;
  /** The host is stopping: stop the hub's heartbeats and close its sessions. */
  close?(): void;
}

export interface LiveSession {
  space: string;
  principal: CtxSeed["principal"];
  device: string;
  actingFor?: string | undefined;
  /** the device session behind the socket, when it has one (the local admin token has none) */ sessionId?:
    | string
    | undefined;
}
export interface HelloFrame {
  t: "hello";
  cursor?: number;
  epoch?: number;
}
export interface LiveOptions {
  /** An upgrade another route on this server owns (the node's computer stream): the hub leaves it alone, neither answering nor closing it. */
  claims?(req: http.IncomingMessage): boolean;
  /** Who is this upgrade request? null refuses it (401). */
  session(headers: http.IncomingHttpHeaders, url: URL): LiveSession | null | Promise<LiveSession | null>;
  /**
   * Is the session behind an open socket still signed in? Asked before every `call` frame: a session that ended (signed out, revoked from the devices list, its device revoked, its person
   * suspended or removed) is refused and its socket closed, so ending a session is in force on a socket that was already open the moment the ending call returns. Omitted: never asked.
   */
  live?(session: LiveSession): boolean;
  /**
   * The same question answered from memory, for what the Space sends on its own (every publish asks it once per open socket): the sessions this daemon has seen end, and the person's status in
   * the access snapshot. Frames coming in and calls still ask `live`, which reads the database, as the backstop. Omitted: `live` is asked for both.
   */
  liveFast?(session: LiveSession): boolean;
  invoke?: Invoke;
  /** A person on an open socket says they are typing in a chat: the host decides who is told (only people who may read it), and how often. Nothing is stored. */
  typing?(person: string, threadId: string): void;
  /**
   * Sync's live hub (ARCH 5.9). When given, a socket speaks the sync protocol: hello is answered by the hub (hello_ok { ok: { serverVersion, epoch, serverHlc, mode, head, entityVersions } }),
   * `ev` batches are the filtered pull, acks and heartbeats are the hub's. This server keeps the RFC 6455 framing, the session check, `call` frames (low-latency capability calls) and purge.
   * Without it the socket keeps its own envelope replay (eventsSince), which is what the echo path and the older tests use.
   */
  sync?: SyncHubPort;
  /** The events after a cursor, oldest first: what a (re)connecting device is replayed. */
  eventsSince?(space: string, cursor: number): EventEnvelope[];
  head?(space: string): number;
  sink?: LogSink;
  spans?: SpanSink;
  hbMs?: number;
  deadMs?: number;
  now?: () => number;
}

interface Conn {
  id: string;
  session: LiveSession;
  socket: Duplex;
  reader: FrameReader;
  lastSeen: number;
  acked: number;
  pending: EventEnvelope[];
  closed: boolean;
  /** when the socket opened and when the first hello_ok was written to it (a sync socket), in ms of the daemon's clock: logged when it closes */
  openedAt: number;
  helloAt?: number;
  /** the build the client named in its hello, kept for the close line */
  appVersion?: string;
  /** why the socket closed, as the peer or this side said it */
  why?: string;
  /** calls on this socket still being answered, and whether its session ended meanwhile (it closes once those answers are out, and nothing else is sent to it) */
  inflight: number;
  ending: boolean;
  /** set when the socket speaks through sync's hub */
  link?: { frame(f: unknown): void; gone(reason: string): void; session: { close(reason?: string): void } };
}

export interface LiveHub {
  server: http.Server;
  listen(port?: number): Promise<number>;
  /** Number the events, send them to every connected device of the Space and keep them until acked. */
  publish(space: string, events: EventEnvelope[]): void;
  /** A live turn frame (text as it is written) to the sockets whose person `allow` accepts, in the order given. Never replayed, never held for an ack: a device that missed it reads the finished message. */
  publishTurn(
    frame:
      | { t: "turn"; turn: string; delta: Record<string, unknown> }
      | { t: "typing"; threadId: string; person: string },
    allow: (personId: string) => boolean | Promise<boolean>,
  ): void;
  /** An ephemeral frame (a huddle's audio, a cut, a peer's offer) to every open socket of these people in the Space, now. Never numbered, never replayed, never held for an ack: a device that was not there for it misses it. Returns how many sockets were sent it. */
  publishTo?(space: string, persons: readonly string[], frame: Record<string, unknown>): number;
  /** Rows changed with no event of this computer's own (another computer of a Personal Space synced them, host/src/peers): every app on the Space gets the bare `changed` tick and re-reads. */
  poke?(space: string): void;
  connections(space?: string): { device: string; acked: number; pending: number }[];
  /** A person's epoch moved: every socket of theirs is told to purge and closed. Returns how many. (The sync module's LiveHub port.) */
  purge(person: string, epoch: number): number;
  /** One device was revoked: only its socket is told to purge and closed. Returns how many. */
  purgeDevice(person: string, device: string, epoch: number): number;
  /** A session ended (signed out, revoked) or its person can no longer act (suspended, removed): its open sockets are closed, so nothing more reaches them. Returns how many. */
  endSessions?(match: { sessionId?: string; person?: string }): number;
  close(): Promise<void>;
}

/** How long the daemon keeps an idle HTTP connection open: longer than a reverse proxy keeps one (Caddy: 2 minutes). */
export const KEEP_ALIVE_MS = 125_000;
/** How long a stop waits for the sockets to say goodbye before it closes them itself. */
const STOP_GRACE_MS = 1_000;

export function createLiveHub(o: LiveOptions): LiveHub {
  const hbMs = o.hbMs ?? HEARTBEAT_MS,
    deadMs = o.deadMs ?? HEARTBEAT_DEAD_MS,
    now = o.now ?? Date.now;
  const conns = new Map<string, Conn>(); // key: the connection's own id; oldest first
  const spans: SpanSink = o.spans ?? o.sink ?? { span: () => {} };
  const sink = o.sink;
  if (sink) onSocketFault((fault) => sink.logger({ space: "-", place: "ws" }).error("ws.message_threw", fault));
  const key = (s: LiveSession): string => `${s.space}\u0000${s.device}`;

  const server = http.createServer((_req, res) => {
    res.writeHead(426, { "content-type": "text/plain" }).end("upgrade required");
  });
  // A server that closes an idle connection sooner than the proxy in front of it (Caddy keeps its upstream connections idle for 2 minutes) or a browser reuses it resets the first request that goes out on it,
  // and a POST is not retried: a person's save fails at random. Node's own default is 5 s. The idle time is raised above the proxy's, and the header time above that (Node needs it longer).
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 1_000;
  // A connection that is reset, or that the server cannot read, is the "Failed to fetch" a page shows when its first read goes out (seen once in about twenty runs of a walk on a busy box, cause not known). Say what
  // happened, with the request that was on the connection and how it had been used, so the next time it is found from the log and not guessed. Never the query: an address can carry a ticket.
  const opened = new WeakMap<net.Socket, number>();
  // every connection, also one that was upgraded: node's closeAllConnections() leaves those alone, and close() waits for them for good (a live view of a browser, a desktop or a terminal)
  const sockets = new Set<net.Socket>();
  server.on("connection", (s) => {
    sockets.add(s);
    s.once("close", () => sockets.delete(s));
  });
  const noteSocket = (what: string, socket: net.Socket, error?: unknown): void => {
    const e = error as { code?: unknown; message?: unknown } | undefined;
    // the request that was on the connection when it failed (Node keeps it on the socket while it is answered); the daemon replaces this server's own request handler, so it is read from the socket
    const req = (socket as { _httpMessage?: { req?: { method?: string; url?: string } } })._httpMessage?.req;
    o.sink?.logger({ space: "-", place: "http" }).warn(what, {
      code: typeof e?.code === "string" ? e.code : undefined,
      reason: typeof e?.message === "string" ? e.message.slice(0, 120) : undefined,
      remotePort: socket.remotePort,
      inFlight: req ? `${req.method ?? ""} ${(req.url ?? "").split("?")[0]}` : undefined,
      bytesRead: socket.bytesRead,
      bytesWritten: socket.bytesWritten,
      msOpen: now() - (opened.get(socket) ?? now()),
    });
  };
  server.on("connection", (socket) => {
    opened.set(socket, now());
    socket.on("error", (e) => noteSocket("http.socket_error", socket, e));
  });
  // Node's own answer to a request it cannot read (a 400 and the connection closed) is kept; it is now also said
  server.on("clientError", (error, socket) => {
    noteSocket("http.client_error", socket as net.Socket, error);
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    else socket.destroy();
  });

  let turnChain: Promise<void> = Promise.resolve();
  const send = (c: Conn, frame: Record<string, unknown>): void => {
    if (c.closed) return;
    if (frame["t"] === "hello_ok" && c.helloAt === undefined) c.helloAt = now();
    c.socket.write(encodeFrame(0x1, Buffer.from(wholeJson(frame))));
  };
  const logClosed = (c: Conn, code: number, why: string): void => {
    // the reason and the times: a socket that closes ten seconds after it opens says whether hello_ok was ever sent, and who closed it (this side, or "bye" from the peer's close frame)
    o.sink?.log({
      space: c.session.space,
      level: 20,
      msg: "live.closed",
      device: c.session.device,
      actor: c.session.principal.id,
      result: String(code),
      app_version: c.appVersion,
      attrs: {
        reason: why,
        openMs: Math.max(0, now() - c.openedAt),
        ...(c.helloAt !== undefined ? { helloOkMs: Math.max(0, c.helloAt - c.openedAt) } : { helloOk: false }),
      },
    });
  };
  const close = (c: Conn, code: number, why: string): void => {
    if (c.closed) return;
    c.closed = true;
    const reason = Buffer.from(why).subarray(0, 100);
    const body = Buffer.alloc(2 + reason.length);
    body.writeUInt16BE(code, 0);
    reason.copy(body, 2);
    try {
      c.socket.write(encodeFrame(0x8, body));
      c.socket.end();
    } catch { // standard-ok: the socket is already gone, and the lines below still take the connection off the list
      /* already gone */
    }
    conns.delete(c.id);
    contained(() => c.link?.gone(why));
    logClosed(c, code, why);
  };
  const purgeWhere = (match: (c: Conn) => boolean, epoch: number, code: number, why: string): number => {
    let n = 0;
    for (const c of [...conns.values()]) {
      if (c.closed || !match(c)) continue;
      send(c, { t: "purge", epoch });
      close(c, code, why);
      n++;
    }
    return n;
  };
  const eventFrame = (e: EventEnvelope) => ({ t: "ev", seq: e.seq, items: [e], tr: e.traceId });
  // The session behind every socket is asked again before anything goes in or out (o.live): no frame from a session that ended is handled, and nothing more reaches it. A socket whose call
  // ended its own session (signing out over it) gets that call's answer first, then closes.
  const stillLive = (c: Conn): boolean => !o.live || o.live(c.session);
  const stillLiveFast = (c: Conn): boolean => (o.liveFast ? o.liveFast(c.session) : stillLive(c));
  const ended = (c: Conn): void => {
    if (c.closed) return;
    if (c.inflight > 0) {
      c.ending = true;
      return;
    }
    close(c, 1008, "auth.session_ended");
  };
  /** A frame the Space sends on its own (events, ticks, sync batches, turn text): only to a socket whose session is still live. */
  const sendLive = (c: Conn, frame: Record<string, unknown>): void => {
    if (c.closed || c.ending) return;
    if (!stillLiveFast(c)) {
      ended(c);
      return;
    }
    send(c, frame);
  };

  async function onCall(
    c: Conn,
    f: { id?: unknown; cap?: unknown; input?: unknown; tr?: unknown; v?: unknown },
  ): Promise<void> {
    const id = typeof f.id === "string" || typeof f.id === "number" ? f.id : null;
    if (!o.invoke || typeof f.cap !== "string") {
      send(c, {
        t: "res",
        id,
        ok: false,
        error: { code: "validation.bad_input", message: "a call names a capability" },
      });
      return;
    }
    if (c.ending || !stillLive(c)) {
      send(c, {
        t: "res",
        id,
        ok: false,
        error: { code: "auth.unauthenticated", message: "This session has ended. Sign in again." },
      });
      ended(c);
      return;
    }
    c.inflight++;
    const from = parseTr(f.tr);
    const tracer = createTracer(spans, { ...(from ? { from } : {}), now });
    const log = o.sink?.logger({
      space: c.session.space,
      trace_id: tracer.traceId,
      actor: c.session.principal.id,
      device: c.session.device,
      cap: f.cap,
    });
    let rootSpan = "";
    try {
      const r = await tracer.span("ws.call", async (s) => {
        rootSpan = s.spanId;
        log?.info("ws.call", { cap: f.cap });
        const seed: CtxSeed = {
          space: c.session.space,
          principal: c.session.principal,
          trace: { traceId: tracer.traceId, spanId: s.spanId },
          device: c.session.device,
          origin: "user",
          ...(c.session.actingFor ? { actingFor: c.session.actingFor } : {}),
          ...(typeof f.v === "number" ? { v: f.v } : {}),
        };
        return o.invoke!(f.cap as string, f.input, seed);
      });
      send(c, { t: "res", id, ok: true, data: r, tr: formatTr({ traceId: tracer.traceId, spanId: rootSpan }) });
    } catch (e) {
      const err =
        e instanceof HostError
          ? e.error
          : { code: "internal.unexpected", message: "Something went wrong on our side.", traceId: tracer.traceId };
      log?.warn("ws.call.failed", { code: err.code });
      send(c, { t: "res", id, ok: false, error: err, tr: tracer.traceId });
    } finally {
      c.inflight--;
      if (c.ending && c.inflight === 0) close(c, 1008, "auth.session_ended");
    }
  }

  function onFrame(c: Conn, text: string): void {
    c.lastSeen = now();
    let f: Record<string, unknown>;
    try {
      const j: unknown = JSON.parse(text);
      if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("not an object");
      f = j as Record<string, unknown>;
    } catch {
      close(c, 1003, "frames are JSON objects");
      return;
    }
    // a frame from a session that ended goes nowhere: not to sync's session (a push, a pull) and not to the legacy envelope; a call answers that it ended
    if (f["t"] !== "call" && !stillLive(c)) {
      ended(c);
      return;
    }
    // a build number only: whatever else a client puts there stays out of the log
    if (f["t"] === "hello") {
      const named = (f["hello"] as { appVersion?: unknown } | undefined)?.appVersion;
      if (typeof named === "string" && /^[0-9A-Za-z._ ()+-]{1,32}$/.test(named)) c.appVersion = named;
    }
    // a typing frame is the host's own: it never reaches sync's hub, and only a person's own socket may send one
    if (f["t"] === "typing") {
      if (c.session.principal.kind === "person" && typeof f["threadId"] === "string")
        o.typing?.(c.session.principal.id, f["threadId"]);
      return;
    }
    if (c.link && f["t"] !== "call") {
      c.link.frame(f);
      return;
    }
    switch (f["t"]) {
      case "hello": {
        const cursor = typeof f["cursor"] === "number" && f["cursor"] >= 0 ? f["cursor"] : 0;
        send(c, { t: "hello_ok", head: o.head?.(c.session.space) ?? 0, mode: "live" });
        c.acked = cursor;
        const missed = o.eventsSince?.(c.session.space, cursor) ?? [];
        c.pending = missed.slice();
        for (const e of missed) send(c, eventFrame(e));
        return;
      }
      case "hb":
        return; // lastSeen is the point
      case "ack": {
        const seq = typeof f["seq"] === "number" ? f["seq"] : -1;
        if (seq > c.acked) {
          c.acked = seq;
          c.pending = c.pending.filter((e) => e.seq > seq);
        }
        return;
      }
      case "call":
        void onCall(c, f);
        return;
      default:
        send(c, { t: "error", code: "validation.bad_input", message: "unknown frame" });
    }
  }

  server.on(
    "upgrade",
    guardUpgrade(
      (req, socket: Duplex) => {
        socket.on("error", () => socket.destroy()); // r40
        if (!requestTargetOk(req.url)) {
          socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
          return;
        }
        if (o.claims?.(req)) return;
        void (async () => {
          const wsKey = req.headers["sec-websocket-key"];
          if (String(req.headers["upgrade"]).toLowerCase() !== "websocket" || typeof wsKey !== "string") {
            socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
            return;
          }
          let session: LiveSession | null = null;
          try {
            session = await o.session(req.headers, safeUrl(req.url, "http://live"));
          } catch {
            session = null;
          }
          if (!session) {
            socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
            return;
          }
          const accept = crypto
            .createHash("sha1")
            .update(wsKey + GUID)
            .digest("base64");
          socket.write(
            `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
          );
          const c: Conn = {
            id: crypto.randomUUID(),
            session,
            socket,
            reader: new FrameReader(),
            lastSeen: now(),
            openedAt: now(),
            acked: 0,
            pending: [],
            closed: false,
            inflight: 0,
            ending: false,
          };
          // A device holds one live socket: a newer connection replaces the older (the perf budget connection_count), before the hub is told about the new one.
          // A web page is the exception: every tab of a browser is the same device, and each keeps its own, or two tabs would throw each other off for as long as both are open.
          const web = deviceClassOf(req.url) === "web";
          const same = [...conns.values()].filter((x) => key(x.session) === key(session));
          for (const old of same.slice(0, Math.max(0, same.length + 1 - (web ? MAX_WEB_TABS : 1))))
            close(old, 4000, web ? "too many open tabs" : "replaced by a newer connection from this device");
          if (o.sync) {
            const frameCbs: Array<(f: unknown) => void> = [],
              closeCbs: Array<(r: string) => void> = [];
            const sess = o.sync.accept(
              {
                send: (frame) => sendLive(c, frame as Record<string, unknown>),
                close: (reason) =>
                  close(c, reason === "purged" || reason === "auth.device_revoked" ? 4003 : 1000, reason ?? "closed"),
                onFrame: (cb) => {
                  frameCbs.push(cb);
                },
                onClose: (cb) => {
                  closeCbs.push(cb);
                },
              },
              { person: session.principal.id, device: session.device, deviceClass: deviceClassOf(req.url) },
            );
            c.link = {
              frame: (f) => {
                for (const cb of frameCbs) cb(f);
              },
              gone: (r) => {
                for (const cb of closeCbs) cb(r);
              },
              session: sess,
            };
          }
          if (!c.closed) conns.set(c.id, c); // a revoked device was already told and closed inside accept
          o.sink?.log({
            space: session.space,
            level: 20,
            msg: "live.opened",
            device: session.device,
            actor: session.principal.id,
          });
          const read = (chunk: Buffer): void => {
            for (const m of c.reader.push(chunk)) {
              if (m.opcode === 0x1) onFrame(c, m.data.toString("utf8"));
              else if (m.opcode === 0x9) socket.write(encodeFrame(0xa, m.data));
              else if (m.opcode === 0x8) {
                close(c, 1000, "bye");
                return;
              }
            }
            if (c.reader.error) close(c, c.reader.error.code, c.reader.error.why);
          };
          socket.on("data", (chunk: Buffer) => {
            if (!contained(() => read(chunk))) close(c, 1011, "a message could not be handled");
          });
          // a phone that loses its network, or is put to sleep, hangs up without a close frame: that end is written down too, as 1006
          let broke = "";
          socket.on("close", () => {
            // an end after a socket error still has to be told: only close() above has told it already
            const told = c.closed && broke === "";
            c.closed = true;
            conns.delete(c.id);
            if (told) return;
            contained(() => c.link?.gone("peer closed"));
            logClosed(c, 1006, broke || "peer gone without a close frame");
          });
          socket.on("error", (e: NodeJS.ErrnoException) => {
            if (!c.closed) broke = `socket error ${e.code ?? ""}`.trim();
            c.closed = true;
          });
        })();
      },
      (where, error) =>
        o.sink?.logger({ space: "-", place: "ws" }).error("ws.upgrade_threw", { where, ...errorLine(error) }),
    ),
  );

  // heartbeat and dead-peer detection
  const timer = setInterval(() => {
    for (const c of [...conns.values()]) {
      if (c.link) continue; // sync's hub keeps its own heartbeat and dead-peer rule
      if (now() - c.lastSeen > deadMs) {
        close(c, 4001, "heartbeat missed");
        continue;
      }
      send(c, { t: "hb", seq: o.head?.(c.session.space) ?? 0 });
    }
  }, hbMs);
  timer.unref();

  return {
    server,
    listen: (port = 0) =>
      new Promise((resolve) =>
        server.listen(port, "127.0.0.1", () => resolve((server.address() as { port: number }).port)),
      ),
    publish(space, events) {
      o.sync?.commit();
      // A sync session is sent filtered row batches by its hub, never raw events. Rows are not everything a screen shows (chat messages, notifications, tasks and counts live in module tables), so the
      // session also gets a bare `changed` tick: no payload, only the newest event number. The client answers by re-reading what is on screen through the normal, authorized calls.
      // what a screen says about itself changes nothing anyone looks at: a tick for it made every open screen read everything again, and those reads made the next log to send
      const tick = tickFor(events);
      for (const c of conns.values()) {
        if (c.session.space !== space) continue;
        if (c.link) {
          if (tick) sendLive(c, tick);
          continue;
        }
        if (c.closed || c.ending || !stillLiveFast(c)) {
          ended(c);
          continue;
        }
        for (const e of events) {
          c.pending.push(e);
          send(c, eventFrame(e));
        }
      }
    },
    poke(space) {
      for (const c of [...conns.values()])
        if (c.session.space === space && c.link) sendLive(c, { t: "changed", seq: o.head?.(space) ?? 0 });
    },
    publishTurn(frame, allow) {
      turnChain = turnChain
        .then(async () => {
          const targets = [...conns.values()].filter((c) => !c.closed);
          const verdict = new Map<string, boolean>();
          for (const c of targets) {
            const who = c.session.principal.id;
            if (!verdict.has(who)) verdict.set(who, await Promise.resolve(allow(who)).catch(() => false));
          }
          for (const c of targets) if (verdict.get(c.session.principal.id)) sendLive(c, frame);
        })
        .catch(() => undefined);
    },
    publishTo(space, persons, frame) {
      let n = 0;
      for (const c of conns.values()) {
        if (c.closed || c.ending || c.session.space !== space || c.session.principal.kind !== "person") continue;
        if (!persons.includes(c.session.principal.id)) continue;
        sendLive(c, frame);
        n++;
      }
      return n;
    },
    connections: (space) =>
      [...conns.values()]
        .filter((c) => !space || c.session.space === space)
        .map((c) => ({ device: c.session.device, acked: c.acked, pending: c.pending.length })),
    purge: (person, epoch) => purgeWhere((c) => c.session.principal.id === person, epoch, 4004, "purged"),
    purgeDevice: (person, device, epoch) =>
      purgeWhere(
        (c) => c.session.principal.id === person && c.session.device === device,
        epoch,
        4003,
        "auth.device_revoked",
      ),
    endSessions: (m) => {
      let n = 0;
      for (const c of [...conns.values()]) {
        if (c.closed) continue;
        if (
          (m.sessionId !== undefined && c.session.sessionId === m.sessionId) ||
          (m.person !== undefined && c.session.principal.id === m.person)
        ) {
          ended(c);
          n++;
        }
      }
      return n;
    },
    close: () =>
      new Promise((resolve) => {
        clearInterval(timer);
        for (const c of [...conns.values()]) close(c, 1001, "server stopping");
        try {
          o.sync?.close?.();
        } catch {
          /* the sockets are already closed */
        }
        // standard-ok: the scheduler is already closed when the server stops
        const rest = setTimeout(() => {
          for (const s of sockets) s.destroy();
        }, STOP_GRACE_MS);
        server.close(() => {
          clearTimeout(rest);
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
