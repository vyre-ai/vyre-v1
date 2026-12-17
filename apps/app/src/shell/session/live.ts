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
  onChange(seq: number): void;
  onStatus?(s: LiveStatus): void;
  /** A `turn` frame: text of an agent's reply as it is written (apps/app/src/shell/session/turn-streams.ts). */
  onTurn?(frame: unknown): void;
  /** A `typing` frame: someone who may read a chat is typing in it. */
  onTyping?(frame: unknown): void;
  /** The server told this device to purge (a revoke or an epoch bump, ARCH 5.7); the manager halts after it. */
  onPurge?(epoch: number): void;
  /**
   * The link was cut young three times in a row (a page that redials every few seconds for ever): this device starts over, with no agreed epoch and no cursor, as a device that has just signed in. The
   * session may drop what it kept for the device (its epoch) and, if it can, sign this device in again for a new device id (that is the session's to do: a socket cannot change who it is).
   */
  onRestart?(): void;
  /**
   * A call that tells the link when this page is used again (the tab comes to the front, the window is focused): it returns what undoes it. A link whose socket was taken over ("replaced by a newer
   * connection from this device": another tab, another browser profile, the desktop app on the same device key) goes quiet and waits for this call before it dials again, so two pages never take the
   * socket from each other in turn. The default listens to the page's visibilitychange and focus events.
   */
  wake?(cb: () => void): () => void;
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
    return openSocket(new WS(socketPath(ep.url, ticket)), signal);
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

/** The page is used again: its tab is shown or its window is focused. */
function pageWake(cb: () => void): () => void {
  const g = globalThis as {
    document?: { visibilityState?: string; addEventListener?: Function; removeEventListener?: Function };
    addEventListener?: Function;
    removeEventListener?: Function;
  };
  const onVisible = (): void => {
    if (g.document?.visibilityState === "visible") cb();
  };
  g.document?.addEventListener?.("visibilitychange", onVisible);
  g.addEventListener?.("focus", cb);
  return () => {
    g.document?.removeEventListener?.("visibilitychange", onVisible);
    g.removeEventListener?.("focus", cb);
  };
}

/** The close reason the server gives a socket that a newer connection of the same device replaced (host/src/ws.ts). */
const REPLACED = /^replaced/;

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

  const now = (): number => o.scheduler?.now() ?? Date.now();
  let unwake: (() => void) | null = null;
  let passiveAt = 0;
  const passive = (): void => {
    if (!conn) return;
    const old = conn;
    conn = null;
    old.stop();
    set("offline");
    passiveAt = now();
    unwake?.();
    unwake = (o.wake ?? pageWake)(() => {
      // the event that made the other page win (a focus change at the same moment) is not "used again"
      if (now() - passiveAt < 1000) return;
      unwake?.();
      unwake = null;
      if (!conn) link.start();
    });
  };
  const link: LiveLink = {
    start() {
      if (conn) return;
      const baseDial = o.dial ?? webSocketDial(o.token);
      conn = createConnection({
        space: o.baseUrl,
        endpoints: [endpoint("direct", socketBase(o.baseUrl))],
        // a socket the server closed because a newer one of this device took its place is not redialled at once (the other page would take it back, and so on, fifty times a second): this link
        // goes quiet and dials again when the page is used (see `wake`)
        dial: async (ep, signal) => {
          const t = await baseDial(ep, signal);
          return {
            ...t,
            onClose: (cb: (reason: string) => void) =>
              t.onClose((reason: string) => {
                // quiet first: the manager's own handling of this close would dial again at once
                if (REPLACED.test(reason)) passive();
                cb(reason);
              }),
          };
        },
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
          frame: (f) => {
            const t = f as { t?: unknown; seq?: unknown };
            if (t.t === "changed" && typeof t.seq === "number") o.onChange(t.seq);
            else if (t.t === "turn") o.onTurn?.(f);
            else if (t.t === "typing") o.onTyping?.(f);
          },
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
      unwake?.();
      unwake = null;
      conn?.stop();
      conn = null;
      set("offline");
    },
    status: () => status,
  };
  const restart = (): void => link.start();
  return link;
}
