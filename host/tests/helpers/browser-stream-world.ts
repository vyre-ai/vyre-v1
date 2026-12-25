// Shared by the tests of the live view's relay: a fake browser service (MJPEG and a WebSocket, with the same wire as images/space-browser), the relay in front of it, and a viewer.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { acceptPeer } from "../../src/ws.ts";
import { createBrowserStream } from "../../src/routes/browser-stream.ts";
import type { BrowserOpened } from "../../src/routes/browser-stream.ts";

export async function world() {
  const upstreamInput: string[] = [];
  const upstream = http.createServer((req, res) => {
    if (new URL(req.url ?? "/", "http://x").pathname !== "/stream") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=vyreframe" });
    const t = setInterval(
      () => res.write("--vyreframe\r\ncontent-type: image/jpeg\r\ncontent-length: 4\r\n\r\nJPEG\r\n"),
      20,
    );
    res.once("close", () => clearInterval(t));
  });
  upstream.on("upgrade", (req, socket, head) => {
    const peer = acceptPeer(req, socket, head, 4096);
    if (!peer) return;
    const t = setInterval(() => peer.send(new Uint8Array([0xff, 0xd8, 1, 2, 0xff, 0xd9])), 20);
    peer.onClose(() => clearInterval(t));
    peer.onMessage((d) => {
      const text = d.toString("utf8");
      upstreamInput.push(text);
      const seq = (JSON.parse(text) as { seq?: number }).seq ?? 0;
      peer.send(JSON.stringify({ t: "ack", seq }));
    });
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const up = (upstream.address() as AddressInfo).port;
  const tickets = new Map<string, BrowserOpened>();
  let holds: boolean | (() => Promise<boolean>) = true;
  let sees: boolean | "silence" | "slow" = true;
  const relay = createBrowserStream({
    open: async (t, agent) => (agent === "agt_dex" ? (tickets.get(t) ?? null) : null),
    maySee: async () => (sees === "slow" ? new Promise<boolean>((r) => setTimeout(() => r(true), 100)) : sees === "silence" ? new Promise<boolean>(() => {}) : sees),
    mayInput: async () => (typeof holds === "function" ? holds() : holds),
    now: Date.now,
    recheckMs: 20,
    answerMs: 200,
  });
  const front = http.createServer((req, res) => {
    if (!relay.handle(req, res)) {
      res.writeHead(404).end();
    }
  });
  front.on("upgrade", (req, socket, head) => {
    if (relay.claims(req)) relay.upgrade(req, socket, head);
    else socket.destroy();
  });
  await new Promise<void>((r) => front.listen(0, "127.0.0.1", r));
  const port = (front.address() as AddressInfo).port;
  const issue = (t: string, input: boolean, personId = "usr_dana"): string => {
    tickets.set(t, {
      url: `http://127.0.0.1:${up}/stream`,
      ws: `ws://127.0.0.1:${up}/ws`,
      personId,
      input,
    });
    return t;
  };
  return {
    port,
    relay,
    issue,
    upstreamInput,
    setSees(v: boolean | "silence" | "slow") {
      sees = v;
    },
    setHolds(v: boolean | (() => Promise<boolean>)) {
      holds = v;
    },
    close: async () => {
      front.closeAllConnections();
      upstream.closeAllConnections();
      front.close();
      upstream.close();
    },
  };
}

export const open = (
  port: number,
  path: string,
): Promise<{
  ws: WebSocket;
  frames: number;
  msgs: Array<{ t: string; seq?: number; reason?: string }>;
  failed: boolean;
}> =>
  new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.binaryType = "arraybuffer";
    const out = { ws, frames: 0, msgs: [] as Array<{ t: string; seq?: number; reason?: string }>, failed: false };
    ws.addEventListener("message", (ev: MessageEvent) => {
      if (typeof ev.data === "string") out.msgs.push(JSON.parse(ev.data));
      else out.frames += 1;
    });
    ws.addEventListener("open", () => resolve(out));
    ws.addEventListener("error", () => {
      out.failed = true;
      resolve(out);
    });
  });
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const ask = async (
  v: { ws: WebSocket; msgs: Array<{ t: string; seq?: number; reason?: string }> },
  m: Record<string, unknown>,
) => {
  const seq = Math.floor(Math.random() * 1e9);
  v.ws.send(JSON.stringify({ ...m, seq }));
  for (let i = 0; i < 60; i++) {
    const got = v.msgs.find((x) => x.seq === seq);
    if (got) return got;
    await sleep(10);
  }
  throw new Error("no answer");
};
