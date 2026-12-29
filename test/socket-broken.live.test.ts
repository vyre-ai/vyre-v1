// A broken message never stops the server: a real server in a process of its own is sent null, a number, a list and broken text on each live address, by someone who has not signed in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { seededDir } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";

const BROKEN = ["null", "7", "[1]", "{broken", '"x"'];
const ADDRESSES = [
  "/terminals/trm_aaa/ws",
  "/browsers/agt_aaa/ws?ticket=none",
  "/computers/cmp_aaa/ws?ticket=none",
  "/compute/stream",
  "/chrome/v1/socket",
  "/sync/v1/ws",
];

/** An open socket, or null where the server refuses one without a sign-in. */
function dial(url: string): Promise<WebSocket | null> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.addEventListener("open", () => resolve(ws));
    ws.addEventListener("error", () => resolve(null));
  });
}
const pong = (ws: WebSocket): Promise<string> =>
  new Promise((resolve) => {
    ws.addEventListener("message", (e) => resolve(String(e.data)), { once: true });
    ws.addEventListener("close", (e) => resolve(`closed ${e.code}`), { once: true });
    ws.send(JSON.stringify({ t: "ping", seq: 3 }));
  });

test("broken messages on the live addresses leave the server and every other connection up", { timeout: 120_000 }, async (t) => {
  const dir = seededDir();
  const { child, d, gone } = await hold(dir);
  let ended = false;
  void gone.then(() => (ended = true));
  t.after(async () => {
    child.kill("SIGKILL");
    await gone;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const at = (p: string): string => d.url.replace("http", "ws") + p;
  const other = (await dial(at("/terminals/trm_bbb/ws")))!;
  assert.ok(other, "a second connection is open");

  let reached = 0;
  for (const address of ADDRESSES)
    for (const text of BROKEN) {
      const ws = await dial(at(address));
      if (!ws) continue;
      reached++;
      ws.send(text);
      // a ping behind it: by the time this is answered or the socket is gone, the server has read the broken one
      await Promise.race([Promise.allSettled([pong(ws)]), new Promise((r) => ws.addEventListener("close", r, { once: true }))]);
      if (address.startsWith("/terminals/")) assert.equal(await pong(ws), '{"t":"pong","seq":3}', `the terminal view ignores ${text}`);
      ws.close();
      if (ended) assert.fail(`the server ended on ${text} at ${address}`);
    }
  assert.ok(reached >= BROKEN.length, "at least the terminal view reads without a sign-in");
  assert.equal(await pong(other), '{"t":"pong","seq":3}', "the other connection is still open");
  assert.equal((await fetch(`${d.url}/v1/`)).status < 600, true, "the server still answers");
  assert.equal(ended, false);
});
