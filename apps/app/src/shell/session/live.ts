// The live link of the open Space (ARCH 5.9): the client connection manager (client/src/connection) over a WebSocket to the Space's live socket (`/sync/v1/ws?ticket=`). A socket address shows up in
// console errors and logs, so the session token never goes in it: each dial trades the token for a one-time ticket that lasts seconds (client/src/gateway/live-ticket.ts). The manager says
// hello with the cursor, acks each numbered batch after it is applied, keeps the heartbeat, fails over between endpoints and reconnects with backoff. Here a batch only tells the session
// "something changed" and the session re-reads the queries on screen; the replica that applies rows replaces that later. A server that answers anything but live (update required, resync)
// leaves the link offline for the session, which then polls.
import { createConnection, endpoint } from "../../../../../client/src/connection/index.ts";
import type { Connection, Dial, Scheduler, Status, Transport } from "../../../../../client/src/connection/index.ts";
import { liveTicket } from "../../../../../client/src/gateway/live-ticket.ts";

export type LiveStatus = "connecting" | "live" | "offline";

export interface LiveLinkOptions {
  /** The Space's address (http or https); the socket address is derived from it. */
  baseUrl: string;
  token(): string | null;
  /** This device, from identity.whoami. */
  deviceId: string;
  /**
   * The sync epoch this device last agreed with the server (kept in the stored session), or undefined on a fresh sign-in. It is NOT identity.whoami's epoch: that counts the key epochs,
   * the server's purge test counts sync epochs. A fresh device has nothing local to wipe, so its first purge answer is the server telling it the current epoch: it adopts that and says hello
   * again. A device that has agreed before is purged for real when its epoch is behind (a revoke, a bump), as before.
   */
  epoch?: number;
  /** True when this device holds anything locally (a replica with rows). Adopting a purge answer's epoch is only for a device with nothing to wipe; the web shell keeps no replica, so the default is false. */
  hasLocalData?(): boolean;
  /** The epoch this device adopted from the server; the session keeps it for the next hello. */
  onEpoch?(epoch: number): void;
  /** The contract hash this build was made with; the server answers update_required when it is too old. */
  registryHash: string;
  appVersion?: string;
  /** A numbered batch arrived: something in the Space changed. */
  onChange(seq: number, work?: boolean): void;
  onStatus?(s: LiveStatus): void;
  /** A `turn` frame: text of an agent's reply as it is written (apps/app/src/shell/session/turn-streams.ts). */
  onTurn?(frame: unknown): void;
  /** A `typing` frame: someone who may read a chat is typing in it. */
  onTyping?(frame: unknown): void;
  /** Any other ephemeral frame with a `t` (huddle signalling and audio): handed to whoever asked for its kind (the v2 surfaces, through the runtime's `frames`). */
  onFrame?(frame: unknown): void;
  /** The server told this device to purge (a revoke or an epoch bump, ARCH 5.7); the manager halts after it. */
  onPurge?(epoch: number): void;
  /**
   * The link was cut young three times in a row (a page that redials every few seconds for ever): this device starts over, with no agreed epoch and no cursor, as a device that has just signed in. The
   * session may drop what it kept for the device (its epoch) and, if it can, sign this device in again for a new device id (that is the session's to do: a socket cannot change who it is).
   */
  onRestart?(): void;
  /** Asks for a one-time ticket to dial with; a page open starts this early so it shares the page's first round. */
  ticketFor?: (baseUrl: string, token: string) => Promise<string>;
  /** Injectable for tests. */
  dial?: Dial;
  scheduler?: Scheduler;
}

export interface LiveLink {
  /** A frame on the live socket (the typing frame); false when there is none. */
  send(frame: unknown): boolean;
  start(): void;
  stop(): void;
  status(): LiveStatus;
}

/** ws(s)://host, the base the manager dials. */
export function socketBase(baseUrl: string): string {
  const u = new URL(baseUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = "";
  u.search = "";
  return u.toString().replace(/\/$/, "");
}

export const socketPath = (base: string, ticket: string): string =>
  `${base}/sync/v1/ws?ticket=${encodeURIComponent(ticket)}`;

/** The http(s) address behind a socket base, where the ticket is asked for. */
const httpBase = (wsBase: string): string => wsBase.replace(/^ws/, "http");

interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e?: { reason?: string }) => void) | null;
  onerror: (() => void) | null;
}

/** A WebSocket as the manager's Transport. Rejects when the socket cannot open. */
export function webSocketDial(
  token: () => string | null,
  ticketFor: (baseUrl: string, token: string) => Promise<string> = liveTicket,
): Dial {
  return async (ep, signal) => {
    const t = token();
    const WS = (globalThis as { WebSocket?: new (u: string) => SocketLike }).WebSocket;
    if (!t || !WS) throw new Error(t ? "no WebSocket on this platform" : "not signed in");
    const ticket = await ticketFor(httpBase(ep.url), t);
    if (signal.aborted) throw new Error("superseded");
    // said at the door too, so the server keeps one link for each tab of this browser
    return openSocket(new WS(`${socketPath(ep.url, ticket)}&deviceClass=web`), signal);
  };
}

function openSocket(ws: SocketLike, signal: AbortSignal): Promise<Transport> {
  return new Promise<Transport>((resolve, reject) => {
    const frames: ((f: unknown) => void)[] = [];
    const closes: ((reason: string) => void)[] = [];
    let opened = false;
    const aborted = (): void => {
      try {
        ws.close(1000, "superseded");
      } catch {
        /* closed */
      }
    };
    ws.onopen = () => {
      opened = true;
      signal.removeEventListener("abort", aborted);
      resolve({
        send: (f) => ws.send(JSON.stringify(f)),
        close: (reason) => {
          try {
            ws.close(1000, reason);
          } catch {
            /* already closed */
          }
        },
        onFrame: (cb) => {
          frames.push(cb);
        },
        onClose: (cb) => {
          closes.push(cb);
        },
      });
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let f: unknown;
      try {
        f = JSON.parse(e.data);
      } catch {
        return;
      }
      for (const cb of frames) cb(f);
    };
    ws.onclose = (e?: { reason?: string }) => {
      if (!opened) reject(new Error("closed before it opened"));
      // what the server said when it closed ("replaced": another page of this device took the socket) goes up, so the manager can tell a cut from a takeover
      for (const cb of closes) cb(typeof e?.reason === "string" && e.reason !== "" ? e.reason : "closed");
    };
    ws.onerror = () => {
      /* onclose follows */
    };
    signal.addEventListener("abort", aborted, { once: true });
  });
}

/** The first wait after a link that died young (a web page): 2 s, doubling to the manager's cap. */
export const WEB_FLAP_BACKOFF_MS = 2_000;

const toLive = (s: Status): LiveStatus =>
  s === "live" ? "live" : s === "connecting" || s === "reconnecting" ? "connecting" : "offline";

/** Where an ephemeral frame of the live socket goes, by its `t`: a change tick re-reads, a turn or typing frame goes to its registry, any other kind goes to whoever listens for it (the v2 surfaces). */
export function routeFrame(f: unknown, o: Pick<LiveLinkOptions, "onChange" | "onTurn" | "onTyping" | "onFrame">): void {
  const t = (f ?? {}) as { t?: unknown; seq?: unknown };
  if (t.t === "changed" && typeof t.seq === "number") o.onChange(t.seq, (t as { work?: unknown }).work === true);
  else if (t.t === "turn") o.onTurn?.(f);
  else if (t.t === "typing") o.onTyping?.(f);
  else if (typeof t.t === "string") o.onFrame?.(f);
}

export function createLiveLink(o: LiveLinkOptions): LiveLink {
  let status: LiveStatus = "offline";
  let cursor = 0;
  let conn: Connection | null = null;
  let epoch = o.epoch ?? 0;
  let trusted = o.epoch !== undefined;
  let adopted = false;
  const set = (s: LiveStatus): void => {
    if (s !== status) {
      status = s;
      o.onStatus?.(s);
    }
  };

  const link: LiveLink = {
    start() {
      if (conn) return;
      conn = createConnection({
        space: o.baseUrl,
        endpoints: [endpoint("direct", socketBase(o.baseUrl))],
        dial: o.dial ?? webSocketDial(o.token, o.ticketFor ?? liveTicket),
        // a page redialing a link that is cut young waits 2 s, then 4, 8 ... up to 30 s, not two seconds for as long as it is open
        flapBackoffMs: WEB_FLAP_BACKOFF_MS,
        hello: () => ({
          deviceId: o.deviceId,
          deviceClass: "web",
          appVersion: o.appVersion ?? "0.0.0",
          registryHash: o.registryHash,
          epoch,
          replica: { entities: {} },
        }),
        cursor: {
          get: () => cursor,
          set: (n) => {
            cursor = n;
          },
        },
        apply: (batch) => {
          o.onChange(batch.seq);
        },
        ...(o.scheduler ? { scheduler: o.scheduler } : {}),
        on: {
          status: (s) => set(toLive(s)),
          flapping: () => {
            // start over as a fresh device: nothing agreed, no cursor, and the next purge answer is adopted like a first sign-in's
            cursor = 0;
            epoch = 0;
            trusted = false;
            adopted = false;
            o.onRestart?.();
          },
          // the server's bare "something changed" tick for what the sync feed does not carry (chat, notifications, tasks, counts): re-read what is on screen
          frame: (f) => routeFrame(f, o),
          purge: (e) => {
            // Adopt only when all three hold: no agreed epoch yet, an empty local replica (cursor 0, nothing held) and this is the first hello of this session. Anything else is a real purge.
            if (!trusted && !adopted && cursor === 0 && !(o.hasLocalData?.() ?? false)) {
              // a fresh device: nothing here to wipe, so adopt the server's epoch and say hello again
              trusted = true;
              adopted = true;
              epoch = e;
              o.onEpoch?.(e);
              const old = conn;
              conn = null;
              queueMicrotask(() => {
                old?.stop();
                restart();
              });
              return;
            }
            o.onPurge?.(e);
          },
        },
      });
      conn.start();
    },
    send: (f) => conn?.send(f) ?? false,
    stop() {
      conn?.stop();
      conn = null;
      set("offline");
    },
    status: () => status,
  };
  const restart = (): void => link.start();
  return link;
}
