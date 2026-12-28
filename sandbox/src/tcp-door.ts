// A short-lived TCP doorway on one host address: accepts connections from one client IP only and forwards them to one upstream address.
// Used for an agent's browser DevTools doorway for one command (modules/terminal/browser-door.ts). No permissions or protocol here.
import { connect, createServer } from "node:net";
import type { Server, Socket } from "node:net";

export interface TcpDoorOptions {
  /** The local address to listen on (for example the workspace network's gateway). */
  listenHost: string;
  /** The only remote IPv4 address allowed to connect. */
  allowedClient: string;
}

export interface TcpDoor {
  /** Listen on `listenHost` port 0. Resolves with the port, or null when it cannot listen. */
  listen(): Promise<number | null>;
  /** Forward accepted connections to this upstream address. Connections before a target are refused. */
  setTarget(host: string, port: number): void;
  /** Stop listening and close every socket. Idempotent. */
  close(): Promise<void>;
}

export function createTcpDoor(o: TcpDoorOptions): TcpDoor {
  const sockets = new Set<Socket>();
  let target: { host: string; port: number } | null = null;
  let closed = false;
  const server: Server = createServer((downstream: Socket) => {
    if (closed || remoteIpv4(downstream.remoteAddress) !== o.allowedClient || target === null) {
      downstream.destroy();
      return;
    }
    const upstream = connect({ host: target.host, port: target.port });
    sockets.add(downstream);
    sockets.add(upstream);
    const drop = (): void => {
      downstream.destroy();
      upstream.destroy();
    };
    downstream.on("close", () => {
      sockets.delete(downstream);
      upstream.destroy();
    });
    upstream.on("close", () => {
      sockets.delete(upstream);
      downstream.destroy();
    });
    downstream.on("error", drop);
    upstream.on("error", drop);
    downstream.pipe(upstream);
    upstream.pipe(downstream);
  });
  server.on("error", () => {
    for (const s of sockets) s.destroy();
  });
  return {
    listen() {
      return new Promise((resolve) => {
        let done = false;
        const finish = (port: number | null): void => {
          if (done) return;
          done = true;
          server.off("error", onError);
          server.off("listening", onListening);
          resolve(port);
        };
        const onError = (): void => finish(null);
        const onListening = (): void => {
          const a = server.address();
          finish(a !== null && typeof a === "object" ? a.port : null);
        };
        server.once("error", onError);
        server.once("listening", onListening);
        try {
          server.listen(0, o.listenHost);
        } catch {
          finish(null);
        }
      });
    },
    setTarget(host, port) {
      if (closed) return;
      target = { host, port };
    },
    async close() {
      if (closed) return;
      closed = true;
      target = null;
      for (const s of sockets) s.destroy();
      sockets.clear();
      if (!server.listening) return;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function remoteIpv4(raw: string | undefined): string {
  if (raw === undefined) return "";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}
