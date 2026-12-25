// A very small WebSocket server for the live test: the handshake, binary frames out, masked text frames in. Enough to stand in for the Space's browser view (host/src/routes/browser-stream.ts).
// It only runs in tests, on 127.0.0.1.
import { createHash } from "node:crypto";
import http from "node:http";
import type { Duplex } from "node:stream";

export interface Conn {
  /** the query string's `t`, which the test uses as the ticket */
  ticket: string;
  messages: Array<Record<string, unknown>>;
  closed: boolean;
  sendBinary(data: Buffer): void;
  sendText(text: string): void;
  terminate(): void;
}

export interface WsServer {
  port: number;
  conns: Conn[];
  close(): void;
}

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** `page` is served at / so a test page can sit on the same origin as the sockets. */
export async function startWsServer(page = ""): Promise<WsServer> {
  const conns: Conn[] = [];
  const sockets = new Set<Duplex>();
  const server = http.createServer((req, res) => {
    if (page && req.url === "/") {
      res.setHeader("content-type", "text/html");
      res.end(page);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  server.on("upgrade", (req, socket: Duplex) => {
    const key = String(req.headers["sec-websocket-key"] ?? "");
    socket.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${createHash("sha1").update(key + GUID).digest("base64")}`, "", ""].join("\r\n"));
    sockets.add(socket);
    const write = (op: number, data: Buffer): void => {
      const n = data.length;
      const head = n < 126 ? Buffer.from([op, n]) : n < 65536 ? Buffer.from([op, 126, n >> 8, n & 255]) : Buffer.from([op, 127, 0, 0, 0, 0, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
      socket.write(Buffer.concat([head, data]));
    };
    const conn: Conn = {
      ticket: new URL(req.url ?? "", "http://x").searchParams.get("t") ?? "",
      messages: [],
      closed: false,
      sendBinary: (data) => write(0x82, data),
      sendText: (text) => write(0x81, Buffer.from(text, "utf8")),
      terminate() {
        socket.destroy();
      },
    };
    conns.push(conn);
    let buf = Buffer.alloc(0);
    socket.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        const op = buf[0]! & 15;
        let len = buf[1]! & 127;
        let at = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          at = 10;
        }
        const masked = (buf[1]! & 128) !== 0;
        const need = at + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        const mask = masked ? buf.subarray(at, at + 4) : null;
        const body = Buffer.from(buf.subarray(at + (masked ? 4 : 0), need));
        if (mask) for (let i = 0; i < body.length; i++) body[i] = body[i]! ^ mask[i % 4]!;
        buf = buf.subarray(need);
        if (op === 1) {
          try {
            conn.messages.push(JSON.parse(body.toString("utf8")) as Record<string, unknown>);
          } catch {
            conn.messages.push({ t: "unreadable" });
          }
        } else if (op === 8) {
          socket.end(Buffer.from([0x88, 0]));
          return;
        }
      }
    });
    const gone = (): void => {
      conn.closed = true;
      sockets.delete(socket);
    };
    socket.on("close", gone);
    socket.on("error", gone);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return {
    port: (server.address() as { port: number }).port,
    conns,
    close() {
      for (const s of sockets) s.destroy();
      server.close();
    },
  };
}
