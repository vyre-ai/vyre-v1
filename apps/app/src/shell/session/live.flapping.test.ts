// The web page's live link (apps/app/src/shell/session/live.ts): a link cut young again and again waits 2 s, then longer (not two seconds for ever), and at the third time the device starts over (no epoch,
// no cursor) and the session is told, once.
import test from "node:test";
import assert from "node:assert/strict";
import { manualScheduler } from "../../../../../client/src/connection/index.ts";
import { elapse, fakeServer, settle } from "../../../../../client/src/connection/testing.ts";
import { WEB_FLAP_BACKOFF_MS, createLiveLink } from "./live.ts";

test("a link cut about nine seconds after it opens waits 2 s, then 4 s, and at the third time the device starts over once", async () => {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  let restarts = 0;
  const link = createLiveLink({
    baseUrl: "http://127.0.0.1:8420",
    token: () => "tok",
    deviceId: "dev_web",
    epoch: 7,
    registryHash: "h",
    onChange: () => undefined,
    onRestart: () => void restarts++,
    dial: srv.dial,
    scheduler: sched,
  });
  link.start();
  await settle();
  const waits: number[] = [];
  for (let i = 0; i < 5; i++) {
    await elapse(sched, 9_000, 1000);
    const before = srv.sockets.length;
    srv.sockets[srv.sockets.length - 1]!.link.server.close("net");
    await settle();
    let waited = 0;
    while (srv.sockets.length === before && waited < 40_000) {
      await elapse(sched, 500, 500);
      waited += 500;
    }
    waits.push(waited);
  }
  assert.equal(WEB_FLAP_BACKOFF_MS, 2_000);
  assert.equal(waits[0], 0);
  assert.ok(waits[1]! >= 2_000 && waits[1]! <= 2_500, String(waits));
  assert.ok(waits[2]! >= 4_000 && waits[2]! <= 4_500, String(waits));
  assert.ok(waits[3]! >= 8_000, String(waits));
  assert.equal(restarts, 1, "started over once");
  // the hello after the restart says no epoch: the device is a fresh one to the server
  const last = srv.got("hello").at(-1) as { hello: { epoch: number; cursor: number } };
  assert.equal(last.hello.epoch, 0);
  assert.equal(last.hello.cursor, 0);
  assert.equal(
    (srv.got("hello")[0] as { hello: { epoch: number } }).hello.epoch,
    7,
    "the first hello carried the stored epoch",
  );
  link.stop();
});
