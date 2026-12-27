// A request that is too large is refused, and the next one on the same connection is still answered (moving day: one large chat stopped all chats after it).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { MAX_BODY_BYTES, requestListener } from "../src/daemon/http.ts";
import { readUpTo } from "../src/read-up-to.ts";

async function serve(listener: http.RequestListener, run: (port: number) => Promise<void>): Promise<void> {
  const server = http.createServer(listener);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    await run((server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

const post = (port: number, agent: http.Agent, body: string): Promise<{ status: number; localPort: number }> =>
  new Promise((resolve, reject) => {
    const req = http.request({ port, host: "127.0.0.1", method: "POST", path: "/v1/x", agent, timeout: 5000 }, (res) => {
      const localPort = req.socket?.localPort ?? 0;
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0, localPort }));
    });
    req.on("timeout", () => req.destroy(new Error("no answer")));
    req.on("error", reject);
    req.end(body);
  });

test("after a too large request the next one on the same connection is answered", async () => {
  const seen: unknown[] = [];
  const listener = requestListener({
    gateway: async (r) => {
      seen.push(r.body);
      return { status: 200, headers: {}, body: { data: null } };
    },
    health: () => ({}),
  });
  await serve(listener, async (port) => {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const large = await post(port, agent, JSON.stringify("x".repeat(MAX_BODY_BYTES + 1_000_000)));
      const small = await post(port, agent, JSON.stringify("small"));
      assert.equal(large.status, 413);
      assert.equal(small.status, 200);
      assert.equal(small.localPort, large.localPort, "the same connection");
      assert.deepEqual(seen, ["small"], "the large one never reached the door");
    } finally {
      agent.destroy();
    }
  });
});

/** Sends without end and says what came back when the server closed. */
const endless = (port: number, piece: Buffer | null): Promise<{ sent: number }> =>
  new Promise((resolve) => {
    let sent = 0;
    const c = net.connect(port, "127.0.0.1", () => {
      c.write("POST / HTTP/1.1\r\nhost: x\r\ncontent-length: 9000000000\r\n\r\n");
      c.write(Buffer.alloc(2000));
      const more = (): void => {
        if (!piece || c.destroyed) return;
        sent += piece.length;
        if (c.write(piece)) setImmediate(more);
        else c.once("drain", more);
      };
      more();
    });
    c.on("error", () => undefined); // the server hung up while we were sending: that is what is tested
    c.resume();
    c.on("close", () => resolve({ sent }));
  });

for (const [name, piece, limits] of [
  ["never ends", Buffer.alloc(1000), { restBytes: 50_000, restMs: 60_000 }],
  ["stops halfway and says nothing", null, { restBytes: 50_000, restMs: 50 }],
] as const)
  test(`a too large request that ${name} is cut off`, { timeout: 10_000 }, async () => {
    let got: unknown;
    const listener: http.RequestListener = (req, res) => {
      void readUpTo(req, 1000, limits).then((r) => {
        got = r;
        res.writeHead(413, { connection: "close" });
        res.end();
      });
    };
    await serve(listener, async (port) => {
      await endless(port, piece);
      assert.deepEqual(got, { ok: false, ended: false });
    });
  });

test("a sender that is gone before the reading starts is an error, not an endless wait", { timeout: 10_000 }, async () => {
  let said = (_: string): void => undefined;
  const outcome = new Promise<string>((done) => (said = done));
  const listener: http.RequestListener = (req) => {
    req.once("close", () => {
      readUpTo(req, 1000).then(
        () => said("read"),
        (e: Error) => said(e.message),
      );
    });
    req.on("error", () => undefined); // the hang-up is what is tested
    setImmediate(() => req.socket.destroy());
  };
  await serve(listener, async (port) => {
    const c = net.connect(port, "127.0.0.1", () => c.write("POST / HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\nabc"));
    c.on("error", () => undefined); // the server hung up
    assert.match(await outcome, /closed before the request was whole/);
  });
});
