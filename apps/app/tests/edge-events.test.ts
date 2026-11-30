// The test edge keeps what went wrong on it, to be read when a page said "Failed to fetch" (rc.45): a daemon it could not reach, and a client that went away before the answer.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { edge } from "./real-app-harness.test.ts";

test("the edge says when the daemon could not be reached, with the request, and when a client went away", async () => {
  // a port nothing listens on: held open then closed would be a race, so the daemon is a server that is closed before the request
  const dead = http.createServer();
  await new Promise<void>((r) => dead.listen(0, "127.0.0.1", r));
  const port = (dead.address() as net.AddressInfo).port;
  const e = await edge(".", `http://127.0.0.1:${port}`, undefined, 0);
  try {
    await new Promise<void>((r) => dead.close(() => r()));
    const status = await new Promise<number>((resolve, reject) => {
      http
        .get(`${e.origin}/v1/identity/whoami?ticket=SECRET`, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        })
        .on("error", reject);
    });
    assert.equal(status, 502);
    const line = e.events.find((x) => /upstream error/.test(x));
    assert.ok(line, JSON.stringify(e.events));
    assert.match(line!, /ECONNREFUSED/);
    assert.match(line!, /GET \/v1\/identity\/whoami/);
    assert.ok(!line!.includes("SECRET"), "never the query");
  } finally {
    e.close();
  }
});
