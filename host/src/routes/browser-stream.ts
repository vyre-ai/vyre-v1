// The live view of an agent's browser in the Space browser, for a viewer who cannot reach the browser service itself (a browser tab on the web app, a phone): the Space relays it.
//   viewer -> Space  GET /browsers/<agent>/stream?ticket=...  (MJPEG) or /browsers/<agent>/ws?ticket=...  (WebSocket: frames down, the person's input up). The ticket is the one
//                    computers.browser.stream or computers.browser.take_over handed out: one use, sixty seconds, for this agent's browser only. It is spent by the computers module (computers.browser_stream_open),
//                    which asks the browser service for its own ticketed address; that address never leaves the Space.
//                    A viewer that watches and then takes over sends the ticket of the take-over on its open line, {t:"control",ticket,seq}, and that line takes input from then on.
//   input            goes upstream only for a take-over ticket whose person still holds the controls, asked again (at most twice a second) so a give-back stops it at once. A watch ticket gets frames, and may give its panel's shape ("shape"), nothing else.
// The browser service (images/space-browser) serves the same two transports as an agent computer, so the viewer is the same one.
import type http from "node:http";
import type { Duplex } from "node:stream";
import { acceptPeer as accept } from "../ws.ts";
import type { Peer } from "../ws.ts";
import { messageObject } from "../socket-fault.ts";
import { makeError } from "./errors.ts";
import { safeUrl } from "../safe-url.ts";
import { yesInTime } from "./yes-in-time.ts";

const TRACE = "0".repeat(32);
const VIEW_PATH = /^\/browsers\/([A-Za-z0-9][A-Za-z0-9_-]{2,79})\/(stream|ws)$/;
const MAX_VIEWER_MESSAGE = 4 * 1024;
const MAX_VIEWS = 16;
const INPUT_CHECK_MS = 500;
const NOT_YOURS = "A person has to take over before the view takes input.";
const INPUT = new Set(["move", "down", "up", "key", "scroll", "type", "go", "tab", "screen"]);

export interface BrowserOpened {
  url: string;
  ws: string;
  personId: string;
  input: boolean;
}
export interface BrowserStreamDeps {
  /** Spend a viewer's ticket for this agent's browser: the browser service's own addresses, who the ticket was issued to, and whether it is a take-over ticket. Null when the ticket is not good. */
  open(ticket: string, agentId: string): Promise<BrowserOpened | null>;
  /** May this person still watch this browser? Asked when a ticket is spent and every `recheckMs` while the view is open: a view ends when its person loses the agent. */
  maySee(agentId: string, personId: string): Promise<boolean>;
  /** Does this person still hold the controls of this agent's browser? */
  mayInput(agentId: string, personId: string): Promise<boolean>;
  now?: () => number;
  /** How often a view is pinged, and how long one that answers nothing (or a MJPEG view that takes no frames) is kept before it is closed. Default 10 s and 30 s. */
  pingMs?: number;
  deadMs?: number;
  /** How often an open view is asked again whether its person may still watch. Default 2 s. */
  recheckMs?: number;
  /** How long the answer to that may take before it counts as a no (yes-in-time.ts). */
  answerMs?: number;
}

interface OpenView {
  agentId: string;
  personId: string;
  /** Ended while it was still opening: it never shows a picture. */
  gone?: boolean;
  asking?: boolean;
  /** Ping it, and close it when nothing came back for too long. */
  ping?(): void;
  end(): void;
}

export interface BrowserStream {
  claims(req: http.IncomingMessage): boolean;
  upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void;
  /** GET /browsers/<agent>/stream. False when the request is not for this route. */
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
  views(): number;
  /** The Space is stopping: every view ends now, so a viewer sees it go at once and opens again, instead of waiting for a dead connection to time out. Returns how many. */
  endAll(): number;
  /** The person can no longer watch (signed out, suspended, removed): every view of theirs ends now. Returns how many. */
  endPerson(personId: string): number;
  /** Somebody takes the controls of this browser: every view of anybody else ends now, also one that is just opening. Returns how many. */
  endOthers(agentId: string, holder: string): number;
}

function plain(res: http.ServerResponse, status: number, code: string, message: string): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: makeError(code as never, TRACE, { message }) }));
}
const refuseUpgrade = (socket: Duplex, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\n\r\n`);
};

// A view counts only while it is alive (second look D, 12 Nov): the holder's own open view keeps a takeover going (sbrowser/hold.ts), so a view whose other end went away (a closed laptop, a proxy that keeps
// the connection) must close here, or it would hold the agent's browser for good. A WebSocket view is pinged and closed when nothing came back for deadMs; a MJPEG view that takes no frame for deadMs
// (its socket is full) is closed too. Closing it closes the view in the browser service, which then counts one view fewer.
export function createBrowserStream(deps: BrowserStreamDeps): BrowserStream {
  const now = deps.now ?? Date.now;
  const PING_MS = deps.pingMs ?? 10_000;
  const DEAD_MS = deps.deadMs ?? 30_000;
  let views = 0;
  // the open views, by whose ticket opened them, so they can be ended the moment that person loses access
  const open = new Set<OpenView>();

  // a ticket lives for minutes, and its person may have lost the agent since it was handed out
  // it counts as open before the question is asked, so whatever ends the views of that moment ends this one too
  const spend = async (ticket: string, agentId: string): Promise<(BrowserOpened & { view: OpenView }) | null> => {
    const opened = ticket ? await deps.open(ticket, agentId).catch(() => null) : null;
    if (!opened) return null;
    const view: OpenView = { agentId, personId: opened.personId, end: () => void (view.gone = true) };
    open.add(view);
    if ((await yesInTime(deps.maySee(agentId, opened.personId), deps.answerMs)) && !view.gone) return { ...opened, view };
    open.delete(view);
    return null;
  };
  /** A ticket shown on an open line: a take-over ticket of the same person for the same browser, and they still have the controls. */
  const mayTakeInput = async (ticket: unknown, agentId: string, personId: string): Promise<boolean> => {
    const given = typeof ticket === "string" ? await deps.open(ticket, agentId) : null;
    return given !== null && given.input && given.personId === personId && (await deps.mayInput(agentId, personId));
  };
  const endWhere = (which: (v: OpenView) => boolean): number => {
    let n = 0;
    for (const v of [...open])
      if (which(v) && open.delete(v)) {
        v.end();
        n++;
      }
    return n;
  };
  /** No answer is a no: the view closes, and whoever may still watch opens it again. One question at a time for each view. */
  const recheck = async (v: OpenView): Promise<void> => {
    if (v.asking) return;
    v.asking = true;
    const sees = await yesInTime(deps.maySee(v.agentId, v.personId), deps.answerMs);
    v.asking = false;
    if (!sees && open.delete(v)) v.end();
  };
  // one timer for every view: it pings the sockets and asks again who may watch, each at its own pace
  const RECHECK_MS = deps.recheckMs ?? 2_000;
  const BEAT_MS = Math.min(PING_MS, RECHECK_MS);
  const pace = (ms: number): number => Math.max(1, Math.round(ms / BEAT_MS));
  let beat = 0;
  const beats = setInterval(() => { // standard-ok: it lives and ends with the open views, it is not a job of the Space
    beat += 1;
    for (const v of [...open]) {
      if (beat % pace(PING_MS) === 0) v.ping?.();
      if (beat % pace(RECHECK_MS) === 0) void recheck(v);
    }
  }, BEAT_MS);
  beats.unref();

  function mjpeg(req: http.IncomingMessage, res: http.ServerResponse, agentId: string): void {
    const ticket = safeUrl(req.url, "http://x").searchParams.get("ticket") ?? "";
    if (views >= MAX_VIEWS)
      return plain(res, 429, "rate_limit.exceeded", "Browsers already have as many viewers as the Space serves.");
    views += 1;
    const abort = new AbortController();
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      views -= 1;
      abort.abort();
    };
    res.once("close", finish);
    void (async () => {
      const opened = await spend(ticket, agentId);
      if (!opened) {
        finish();
        return plain(res, 403, "permission.no_grant", "This view needs a live ticket for this browser.");
      }
      const entry = opened.view;
      res.once("close", () => open.delete(entry));
      let up: Response;
      try {
        up = await fetch(opened.url, { signal: abort.signal });
      } catch {
        open.delete(entry);
        finish();
        return plain(res, 502, "provider.unavailable", "The browser did not open its view.");
      }
      if (!up.ok || !up.body || entry.gone) {
        open.delete(entry);
        abort.abort();
        finish();
        return plain(res, 502, "provider.unavailable", "The browser did not open its view.");
      }
      entry.end = () => {
        entry.gone = true;
        abort.abort();
        res.end();
      };
      res.writeHead(200, {
        "content-type": up.headers.get("content-type") ?? "multipart/x-mixed-replace",
        "cache-control": "no-store",
        connection: "close",
      });
      const reader = up.body.getReader();
      let behindSince = 0;
      // A still page sends no frame, so a viewer that went away (a closed laptop) would never be found out by the frames alone (fourth look, 12 Nov). The last whole frame is kept, sent again when
      // nothing was written for PING_MS, and a timer looks at the socket: one that is gone, or that has taken nothing for DEAD_MS, ends the view and its view in the browser service.
      const BOUNDARY = Buffer.from("--vyreframe");
      let pending = Buffer.alloc(0);
      let lastPart: Buffer | null = null;
      let wroteAt = now();
      const stalled = (): boolean => {
        if (res.writableLength <= 2 * 1024 * 1024) {
          behindSince = 0;
          return false;
        }
        if (behindSince === 0) behindSince = now();
        return now() - behindSince >= DEAD_MS;
      };
      const end = (): void => {
        clearInterval(watch);
        try {
          abort.abort();
        } catch {
          /* gone */
        }
        try {
          res.end();
        } catch {
          /* gone */
        }
        finish();
      };
      const watch = setInterval(
        () => {
          if (done || res.destroyed || res.writableEnded) {
            end();
            return;
          }
          if (stalled()) {
            end();
            return;
          }
          if (lastPart && now() - wroteAt >= PING_MS) {
            res.write(lastPart);
            wroteAt = now();
          }
        },
        Math.max(10, Math.min(PING_MS, DEAD_MS) / 2),
      );
      (watch as { unref?: () => void }).unref?.();
      try {
        for (;;) {
          const { value, done: eof } = await reader.read();
          if (eof || done || entry.gone) break;
          pending = pending.length === 0 ? Buffer.from(value) : Buffer.concat([pending, Buffer.from(value)]);
          for (let at = pending.indexOf(BOUNDARY, 1); at > 0; at = pending.indexOf(BOUNDARY, 1)) {
            lastPart = pending.subarray(0, at);
            pending = pending.subarray(at);
          }
          if (pending.length > 8 * 1024 * 1024) pending = Buffer.alloc(0);
          // a viewer that is behind sees fewer frames, never old ones; one that has taken nothing for DEAD_MS is gone
          if (stalled()) break;
          if (res.writableLength > 2 * 1024 * 1024) continue;
          res.write(value);
          wroteAt = now();
        }
      } catch {
        /* the viewer left or the browser closed it */
      }
      end();
    })().catch(() => {
      finish();
      if (!res.headersSent) plain(res, 500, "internal.unexpected", "The view failed.");
      else res.end();
    });
  }

  function socket(req: http.IncomingMessage, sock: Duplex, head: Buffer, agentId: string): void {
    const ticket = safeUrl(req.url, "http://x").searchParams.get("ticket") ?? "";
    if (views >= MAX_VIEWS) return refuseUpgrade(sock, "429 Too Many Requests");
    views += 1;
    let counted = true;
    const release = (): void => {
      if (counted) {
        counted = false;
        views -= 1;
      }
    };
    void (async () => {
      const opened = await spend(ticket, agentId);
      if (!opened) {
        release();
        return refuseUpgrade(sock, "403 Forbidden");
      }
      const entry = opened.view;
      const up = new WebSocket(opened.ws);
      up.binaryType = "arraybuffer";
      const connected = await new Promise<boolean>((resolve) => {
        up.addEventListener("open", () => resolve(true));
        up.addEventListener("error", () => resolve(false));
        up.addEventListener("close", () => resolve(false));
      });
      if (!connected || entry.gone) {
        open.delete(entry);
        up.close();
        release();
        return refuseUpgrade(sock, "502 Bad Gateway");
      }
      const peer: Peer | null = accept(req, sock, head, MAX_VIEWER_MESSAGE);
      if (!peer) {
        open.delete(entry);
        release();
        try {
          up.close();
        } catch {
          /* gone */
        }
        return;
      }
      let input = { askedAt: 0, ok: Promise.resolve(false) };
      Object.assign(entry, {
        // alive or closed: pinged every PING_MS, closed when nothing came back for DEAD_MS
        ping: () => {
          if (peer.heardAt && now() - peer.heardAt() >= DEAD_MS) {
            open.delete(entry);
            peer.close(1001);
            try {
              up.close();
            } catch { // standard-ok: the browser service is already gone, which is what closing wants
            }
            release();
            return;
          }
          peer.ping?.();
        },
        end: () => {
          entry.gone = true;
          peer.close(1008);
          try {
            up.close();
          } catch {
            /* gone */
          }
        },
      });
      peer.onClose(() => open.delete(entry));
      up.addEventListener("message", (ev: MessageEvent) => {
        if (entry.gone) return;
        if (typeof ev.data === "string") peer.send(ev.data);
        else peer.send(new Uint8Array(ev.data as ArrayBuffer));
      });
      up.addEventListener("close", () => {
        peer.close(1000);
        release();
      });
      peer.onClose(() => {
        release();
        try {
          up.close();
        } catch {
          /* gone */
        }
      });
      peer.onMessage((data, binary) => {
        if (binary) return;
        const text = data.toString("utf8");
        const m: { t?: unknown; seq?: unknown; ticket?: unknown } | null = messageObject(text);
        if (!m) return;
        const seq = typeof m.seq === "number" ? m.seq : 0;
        if (m.t === "ping") {
          peer.send(JSON.stringify({ t: "pong", seq }));
          return;
        }
        if (m.t === "control") {
          // what comes behind the ticket waits for this answer, so the first press needs no trip of its own
          const ok = yesInTime(mayTakeInput(m.ticket, agentId, opened.personId), deps.answerMs);
          input = { askedAt: now(), ok };
          void ok.then((yes) => {
            if (yes) opened.input = true;
            peer.send(JSON.stringify(yes ? { t: "ack", seq } : { t: "refused", seq, reason: NOT_YOURS, lost: true }));
          });
          return;
        }
        // what this viewer is sent (numbered frames, video): it changes nothing in the browser, so watching is enough
        // "shape" is the watcher's panel shape: the browser service takes it only while nobody has the controls
        if (m.t === "view" || m.t === "seen" || m.t === "shape") {
          if (up.readyState === 1) up.send(text);
          return;
        }
        if (typeof m.t !== "string" || !INPUT.has(m.t)) {
          peer.send(JSON.stringify({ t: "refused", seq, reason: "I do not know that input." }));
          return;
        }
        // only a take-over ticket, and only while its person still holds the controls: the service is asked again, not more than twice a second. What comes meanwhile waits for that one answer, in order
        const at = now();
        if (opened.input && at - input.askedAt >= INPUT_CHECK_MS) {
          const answers = Promise.all([yesInTime(deps.mayInput(agentId, opened.personId), deps.answerMs), input.ok]);
          input = { askedAt: at, ok: answers.then(([ok]) => ok) };
        }
        void input.ok.then((ok) => {
          if (ok && up.readyState === 1) up.send(text);
          if (ok) return;
          peer.send(JSON.stringify({ t: "refused", seq, reason: NOT_YOURS, ...(opened.input ? { lost: true } : {}) }));
        });
      });
    })().catch(() => {
      release();
      refuseUpgrade(sock, "500 Internal Server Error");
    });
  }

  return {
    claims(req) {
      return VIEW_PATH.test(safeUrl(req.url, "http://x").pathname);
    },
    upgrade(req, sock, head) {
      const m = VIEW_PATH.exec(safeUrl(req.url, "http://x").pathname);
      if (!m || m[2] !== "ws") return refuseUpgrade(sock, "404 Not Found");
      socket(req, sock, head, m[1]!);
    },
    handle(req, res) {
      const m = VIEW_PATH.exec(safeUrl(req.url, "http://x").pathname);
      if (!m || m[2] !== "stream") return false;
      if (req.method !== "GET") {
        plain(res, 405, "validation.bad_input", "Use GET.");
        return true;
      }
      mjpeg(req, res, m[1]!);
      return true;
    },
    views: () => views,
    endAll: () => endWhere(() => true),
    endPerson: (personId) => endWhere((v) => v.personId === personId),
    endOthers: (agentId, holder) => endWhere((v) => v.agentId === agentId && v.personId !== holder),
  };
}
