// The server stops while somebody has a live view open (an agent's browser, a desktop, a terminal). Those sockets belong to other routes, not to the hub, and no http call ends them:
// a stop that waited for them would never finish, and an update or a restart would hang until the machine kills it.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createLiveHub } from "../src/ws.ts";

/** A socket on the server that asked for an upgrade. `answered` resolves with the first bytes that come back. */
async function dial(port: number, path: string) {
  const socket = net.connect(port, "127.0.0.1");
  const ended = new Promise<string>((r) => socket.once("close", () => r("ended")));
  socket.on("error", () => socket.destroy());
  const answered = new Promise<string>((r) => socket.once("data", (b: Buffer) => r(b.toString("utf8"))));
  await new Promise<void>((r) => socket.once("connect", r));
  socket.write(
    `GET ${path} HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
  );
  return { socket, ended, answered };
}
const within = <T>(p: Promise<T>, ms: number): Promise<T | "still waiting"> =>
  Promise.race([p, new Promise<"still waiting">((r) => setTimeout(() => r("still waiting"), ms).unref())]);

for (const opened of ["open", "still being checked"] as const)
  test(`the server stops while a live view is ${opened}, and the view ends`, async () => {
    const hub = createLiveHub({ session: () => null, claims: (req) => req.url === "/view" });
    const asked = new Promise<void>((r) =>
      hub.server.on("upgrade", (_req, socket) => {
        if (opened === "open") socket.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n");
        r();
      }),
    );
    const port = await hub.listen();
    const view = await dial(port, "/view");
    try {
      await asked;
      if (opened === "open") await view.answered;
      assert.equal(await within(hub.close().then(() => "stopped"), 5_000), "stopped");
      assert.equal(await within(view.ended, 1_000), "ended");
    } finally {
      view.socket.destroy();
    }
  });

test("a stop still tells a signed-in device why, before its socket goes", async () => {
  const hub = createLiveHub({
    session: () => ({ space: "spc_1", principal: { kind: "person", id: "usr_dana" }, device: "dana-dev" }),
  });
  const port = await hub.listen();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/sync/v1/ws`);
  const closed = new Promise<number>((r) => ws.addEventListener("close", (e) => r(e.code)));
  const hello = new Promise<void>((r) => ws.addEventListener("message", () => r()));
  await new Promise<void>((r) => ws.addEventListener("open", () => r()));
  ws.send(JSON.stringify({ t: "hello", cursor: 0 }));
  await hello;
  await hub.close();
  assert.equal(await within(closed, 1_000), 1001);
});
