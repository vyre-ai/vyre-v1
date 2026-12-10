// A socket the server closes because a newer one of this device took its place ("replaced by a newer connection from this device", host/src/ws.ts) is not redialled at once: two pages that share a
// device (two browser profiles, the desktop app, a browser without Web Locks) took the socket from each other about fifty times a second (#973). The link goes quiet and dials when the page is used.
import test from "node:test";
import assert from "node:assert/strict";
import { manualScheduler } from "../../../../../client/src/connection/index.ts";
import { elapse, fakeServer, settle } from "../../../../../client/src/connection/testing.ts";
import { createLiveLink } from "./live.ts";

const REPLACED = "replaced by a newer connection from this device";

function rig() {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  const wakes = new Set<() => void>();
  const status: string[] = [];
  const link = createLiveLink({
    baseUrl: "http://127.0.0.1:8420",
    token: () => "tok",
    deviceId: "dev_web",
    registryHash: "h",
    onChange: () => undefined,
    onStatus: (s) => status.push(s),
    wake: (cb) => {
      wakes.add(cb);
      return () => wakes.delete(cb);
    },
    dial: srv.dial,
    scheduler: sched,
  });
  return { srv, sched, wakes, status, link };
}

test("a socket closed as replaced does not redial: the link is offline and waits until the page is used", async () => {
  const { srv, sched, wakes, status, link } = rig();
  link.start();
  await settle();
  assert.equal(srv.sockets.length, 1);
  assert.equal(link.status(), "live");
  srv.sockets[0]!.link.server.close(REPLACED);
  await settle();
  // a minute on, no new dial
  await elapse(sched, 60_000, 1000);
  assert.equal(srv.sockets.length, 1, "no redial storm");
  assert.equal(link.status(), "offline");
  assert.equal(wakes.size, 1, "it waits for the page to be used");
  // the page is used again (a moment after the takeover): it dials once and is live
  await elapse(sched, 1500, 500);
  for (const w of [...wakes]) w();
  await settle();
  await elapse(sched, 1000, 500);
  assert.equal(srv.sockets.length, 2, "one dial");
  assert.equal(link.status(), "live");
  assert.equal(wakes.size, 0);
  assert.ok(status.includes("offline"));
  link.stop();
});

test("an ordinary cut still redials by itself, and stopping a quiet link drops its wait", async () => {
  const a = rig();
  a.link.start();
  await settle();
  a.srv.sockets[0]!.link.server.close("closed");
  await settle();
  await elapse(a.sched, 3000, 500);
  assert.equal(a.srv.sockets.length, 2, "a plain cut is redialled");
  a.link.stop();
  const b = rig();
  b.link.start();
  await settle();
  b.srv.sockets[0]!.link.server.close(REPLACED);
  await settle();
  assert.equal(b.wakes.size, 1);
  b.link.stop();
  assert.equal(b.wakes.size, 0, "stop removes the wait");
});
