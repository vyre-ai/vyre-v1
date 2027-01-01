// The way an agent's own shell drives its Space browser over the DevTools protocol. A ticket comes from the protected control line (main.ts cdp_ticket) and names one profile and the
// workspace gateway listener that will forward to here. The ticket is single use and short lived; the view port serves the /json/version handshake and the WebSocket only with it.
// Any request carrying an Origin header is refused: a page in some browser is never a DevTools client. Takeover and Stop close every live relay at once.
// Every message in both directions passes the gate (agentgate.ts): only listed commands reach the browser, cookie and sensitive header values are hidden and Vault-filled values scrubbed.
// Each connection works inside a browser session of its own (agentline.ts): it sees and reaches only what it opened, and everything it set up ends with it. While the Vault fills or signs in, the line is paused.
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { acceptWebSocket } from "../../agent-computer/agentd/ws.ts";
import type { WsConn } from "../../agent-computer/agentd/ws.ts";
import type { CdpTap } from "../../agent-computer/agentd/cdp.ts";
import { badInput } from "../../agent-computer/agentd/errors.ts";
import type { Profile, ProfileManager } from "./profiles.ts";
import { createGateState, gateClientMessage, gateServerMessage, seeCookies } from "./agentgate.ts";
import { createLine } from "./agentline.ts";

const TTL_MS = 60_000;
const MAX_TICKETS = 256;

interface TicketEntry {
  exp: number;
  profileId: string;
  wsBase: string;
}

interface Connection {
  ws: WsConn;
  finish: () => void;
}

export interface AgentCdp {
  /** One-use ticket for this profile, bound to the workspace gateway address the shell reaches. */
  mint(profileId: string, wsBase: string): string;
  /** Answer /json/version[/] with the WebSocket address, or return false when the path is not ours. */
  http(req: IncomingMessage, res: ServerResponse, url: URL): boolean;
  /** Accept a DevTools WebSocket on /devtools/agent, or return false when the path is not ours. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL): boolean;
  /** Close every connection and drop every ticket for this profile (taking over, stopping, resetting, forgetting). */
  kick(profileId: string): void;
  close(): void;
}

function ipv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  return parts.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255);
}

function wsBaseOf(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw badInput("The DevTools doorway needs a workspace gateway address.");
  }
  if (
    u.protocol !== "ws:" ||
    u.username !== "" ||
    u.password !== "" ||
    !ipv4(u.hostname) ||
    u.pathname !== "/" ||
    u.search !== "" ||
    u.hash !== "" ||
    !/^\d+$/.test(u.port) ||
    Number(u.port) < 1 ||
    Number(u.port) > 65535
  )
    throw badInput("The DevTools doorway needs a workspace gateway address.");
  return `ws://${u.hostname}:${Number(u.port)}`;
}

function endHttp(socket: Duplex, status: number, reason: string, body: string): void {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\n${body}\n`);
}

function pausedNow(p: Profile): boolean {
  return p.state.stopped || p.state.takeover !== null || p.vaultBusy > 0;
}

function secretsOf(p: Profile, now: number): string[] {
  for (const [k, s] of p.secrets) if (s.exp <= now || s.startId !== p.startId) p.secrets.delete(k);
  return [...p.secrets.keys()];
}

export function createAgentCdp(manager: ProfileManager, log: (m: string) => void): AgentCdp {
  const tickets = new Map<string, TicketEntry>();
  const live = new Map<string, Set<Connection>>();

  const prune = (): void => {
    const now = manager.now();
    for (const [t, e] of tickets) if (e.exp <= now) tickets.delete(t);
  };

  const peekTicket = (value: string | null): TicketEntry | null => {
    if (!value) return null;
    const e = tickets.get(value);
    if (!e) return null;
    if (e.exp <= manager.now()) {
      tickets.delete(value);
      return null;
    }
    return e;
  };

  const takeTicket = (value: string | null): TicketEntry | null => {
    if (!value) return null;
    const e = peekTicket(value);
    if (!e) return null;
    tickets.delete(value);
    return e;
  };

  const remove = (pid: string, c: Connection): void => {
    const set = live.get(pid);
    if (!set) return;
    set.delete(c);
    if (set.size === 0) live.delete(pid);
  };

  const kick = (pid: string): void => {
    for (const [t, e] of tickets) if (e.profileId === pid) tickets.delete(t);
    const set = live.get(pid);
    if (!set) return;
    for (const c of [...set]) c.ws.close(1008);
    live.delete(pid);
  };

  return {
    mint(profileId, rawBase) {
      const wsBase = wsBaseOf(rawBase);
      prune();
      while (tickets.size >= MAX_TICKETS) {
        const first = tickets.keys().next().value;
        if (first === undefined) break;
        tickets.delete(first);
      }
      const ticket = randomBytes(24).toString("hex");
      tickets.set(ticket, { exp: manager.now() + TTL_MS, profileId, wsBase });
      return ticket;
    },

    http(req, res, url) {
      if (url.pathname !== "/json/version" && url.pathname !== "/json/version/") return false;
      if (req.headers.origin !== undefined) {
        res.writeHead(403, { "content-type": "text/plain", "cache-control": "no-store", connection: "close" }).end("Not for pages.\n");
        return true;
      }
      const raw = url.searchParams.get("t");
      const e = peekTicket(raw);
      if (!e || !raw) {
        res.writeHead(401, { "content-type": "text/plain", "cache-control": "no-store", connection: "close" }).end("This DevTools doorway needs its ticket.\n");
        return true;
      }
      const p = manager.get(e.profileId);
      if (pausedNow(p)) {
        res.writeHead(409, { "content-type": "text/plain", "cache-control": "no-store", connection: "close" }).end("The browser is paused.\n");
        return true;
      }
      // The HTTP handshake only reads the socket address; the WebSocket upgrade spends the single-use ticket.
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
        connection: "close",
      }).end(JSON.stringify({ webSocketDebuggerUrl: `${e.wsBase}/devtools/agent?t=${encodeURIComponent(raw)}`, "Protocol-Version": "1.3" }));
      return true;
    },

    upgrade(req, socket, head, url) {
      if (url.pathname !== "/devtools/agent") return false;
      if (req.headers.origin !== undefined) {
        endHttp(socket, 403, "Forbidden", "Not for pages.");
        return true;
      }
      const raw = url.searchParams.get("t");
      const e = takeTicket(raw);
      if (!e) {
        endHttp(socket, 401, "Unauthorized", "This DevTools doorway needs its ticket.");
        return true;
      }
      const p = manager.get(e.profileId);
      if (pausedNow(p)) {
        endHttp(socket, 409, "Conflict", "The browser is paused.");
        return true;
      }
      void (async () => {
        let tap: CdpTap | null = null;
        try {
          const ready = await manager.ensure(e.profileId);
          if (pausedNow(ready)) {
            endHttp(socket, 409, "Conflict", "The browser is paused.");
            return;
          }
          const t = ready.chrome?.tap?.() ?? null;
          if (!t) {
            endHttp(socket, 503, "Service Unavailable", "The browser is not running over its pipe.");
            return;
          }
          tap = t;
          const ws = acceptWebSocket(req, socket, head);
          if (!ws) {
            tap.close();
            return;
          }
          ready.state.busy += 1;
          manager.touch(e.profileId);
          let closed = false;
          let stopTapClose: () => void = () => undefined;
          const gate = createGateState();
          const refuse = (id: unknown, session: unknown, message: string): void => {
            if (!ws.send(JSON.stringify({ id, error: { code: -32000, message }, ...(typeof session === "string" ? { sessionId: session } : {}) }))) ws.close(1011);
          };
          const line = createLine({
            tap: t,
            toAgent(m) {
              if (!ws.send(JSON.stringify(gateServerMessage(m, gate, secretsOf(ready, manager.now()))))) ws.close(1011);
              manager.touch(e.profileId);
            },
            refuse,
            cookies: (result) => seeCookies(gate, result),
            fail: () => ws.close(1011),
            held: () => ready.vaultBusy > 0,
            blocked: () => ready.state.stopped || ready.state.takeover !== null,
            end: () => ws.close(1008),
          });
          const c: Connection = { ws, finish: () => undefined };
          const finish = (): void => {
            if (closed) return;
            closed = true;
            stopTapClose();
            line.close();
            tap?.close();
            remove(e.profileId, c);
            ready.state.busy = Math.max(0, ready.state.busy - 1);
            manager.touch(e.profileId);
          };
          c.finish = finish;
          let set = live.get(e.profileId);
          if (!set) {
            set = new Set();
            live.set(e.profileId, set);
          }
          set.add(c);
          stopTapClose = t.onClose(() => {
            if (!closed) ws.close(1011);
          });
          ws.onClose(finish);
          ws.onMessage((data, binary) => {
            if (closed) return;
            if (binary || typeof data !== "string" || ready.state.stopped || ready.state.takeover !== null) {
              ws.close(1008);
              return;
            }
            let parsed: unknown;
            try {
              parsed = JSON.parse(data);
            } catch {
              ws.close(1008);
              return;
            }
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
              ws.close(1008);
              return;
            }
            const msg = parsed as Record<string, unknown>;
            // The id comes back in the browser's answer, outside this handler: only what can be written back goes to the browser.
            if (typeof msg["id"] !== "number") {
              ws.close(1008);
              return;
            }
            if (ready.vaultBusy > 0) {
              refuse(msg["id"], msg["sessionId"], "The line is paused while the Vault fills or signs in.");
              return;
            }
            const verdict = gateClientMessage(msg);
            if (verdict.answer !== undefined) {
              if (!ws.send(JSON.stringify({ id: msg["id"], result: verdict.answer, ...(typeof msg["sessionId"] === "string" ? { sessionId: msg["sessionId"] } : {}) }))) ws.close(1011);
              return;
            }
            if (!verdict.forward) {
              refuse(msg["id"], msg["sessionId"], verdict.error ?? "Not allowed.");
              return;
            }
            line.send(msg);
            manager.touch(e.profileId);
          });
        } catch {
          tap?.close();
          log(`agent CDP connection failed for profile ${e.profileId}`);
          endHttp(socket, 503, "Service Unavailable", "The browser could not be started.");
        }
      })();
      return true;
    },

    kick,

    close() {
      tickets.clear();
      for (const pid of [...live.keys()]) kick(pid);
    },
  };
}
