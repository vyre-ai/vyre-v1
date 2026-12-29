// A broken message closes its own connection and nothing else. Without the guard around a socket's message and close handling, a throw here is an uncaught exception, which ends a real server.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { acceptPeer, createLiveHub } from "./ws.ts";
import { messageObject, onSocketFault } from "./socket-fault.ts";

async function opened(url: string) {
  const ws = new WebSocket(url);
  const got: string[] = [];
  const closed = new Promise<number>((r) => ws.addEventListener("close", (e) => r(e.code)));
  ws.addEventListener("message", (e) => got.push(String(e.data)));
  await new Promise<void>((yes, no) => {
    ws.addEventListener("open", () => yes());
    ws.addEventListener("error", () => no(new Error("could not connect")));
  });
  const answer = () =>
    new Promise<string>((r) => ws.addEventListener("message", (e) => r(String(e.data)), { once: true }));
  return { ws, got, closed, answer };
}

test("only an object is a message", () => {
  for (const bad of ["null", "7", '"x"', "[1]", "{broken", "", "true"]) assert.equal(messageObject(bad), null, bad);
  assert.deepEqual(messageObject(Buffer.from('{"t":"ping"}')), { t: "ping" });
});

test("a handler that throws on a message or on the close takes only its own connection", async (t) => {
  const faults: string[] = [];
  onSocketFault((f) => faults.push(f.error));
  const server = http.createServer();
  server.on("upgrade", (req, socket, head) => {
    const peer = acceptPeer(req, socket, head, 4096)!;
    peer.onMessage((data) => {
      if (String(data) === "bad") throw new Error("handler broke");
      peer.send("ok");
    });
    peer.onClose(() => {
      throw new Error("close broke");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const other = await opened(url);
  const bad = await opened(url);
  bad.ws.send("bad");
  assert.equal(await bad.closed, 1011);
  const reply = other.answer();
  other.ws.send("hello");
  assert.equal(await reply, "ok", "the other connection still works");
  assert.deepEqual(faults, ["handler broke", "close broke"]);
  other.ws.close();
  await other.closed;
});

test("the live socket: a throw behind a message or a close takes only its own connection", async (t) => {
  let n = 0;
  let onGone = (): void => undefined;
  const hub = createLiveHub({
    session: () => ({ space: "spc_1", principal: { kind: "person", id: "usr_dana" }, device: `dev_${++n}` }),
    sync: {
      accept: (tr) => {
        tr.onFrame((f) => {
          if ((f as { t?: string }).t === "bad") throw new Error("frame broke");
          tr.send({ t: "ok" });
        });
        tr.onClose(() => {
          onGone();
          throw new Error("close broke");
        });
        return { close: () => undefined };
      },
      commit: () => undefined,
    },
  });
  // the server's end of the newest connection
  let held: { destroy(): void } | null = null;
  hub.server.on("upgrade", (_req, socket) => (held = socket));
  const port = await hub.listen();
  t.after(() => hub.close());
  const url = `ws://127.0.0.1:${port}/sync/v1/ws`;
  const other = await opened(url);
  const bad = await opened(url);
  bad.ws.send(JSON.stringify({ t: "bad" }));
  assert.equal(await bad.closed, 1011);
  const reply = other.answer();
  other.ws.send(JSON.stringify({ t: "hello" }));
  assert.equal(await reply, '{"t":"ok"}');
  const gone = await opened(url);
  gone.ws.close();
  await gone.closed;
  // a socket that dies with no close frame takes the other way out
  const raw = net.connect(port, "127.0.0.1");
  await once(raw, "connect");
  raw.write(
    `GET /sync/v1/ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\n\r\n`,
  );
  assert.match(String((await once(raw, "data"))[0]), /101/);
  const died = new Promise<void>((r) => (onGone = r));
  held!.destroy(); // dropped under the server, with no close frame and no error
  await died;
  raw.destroy();
  const again = other.answer();
  other.ws.send(JSON.stringify({ t: "hello" }));
  assert.equal(await again, '{"t":"ok"}', "a close handler that threw took nothing with it");
  other.ws.close();
  await other.closed;
});
