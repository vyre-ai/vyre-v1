// GET /portal/files/<token>: the protections of the route itself, without a daemon.
import test from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { createPortalFileRoute } from "../src/routes/portal-file.ts";

test("a source that keeps guessing file links is turned away after 30 tries, and the link is not looked up", async () => {
  let opened = 0;
  const route = createPortalFileRoute({
    now: () => 1_000,
    open: async () => {
      opened += 1;
      return null;
    },
  });
  const tryOne = (n: number): number => {
    let status = 0;
    const req = { url: `/portal/files/guess${n}`, method: "GET", headers: {}, socket: { remoteAddress: "203.0.113.9" } };
    const res = {
      writeHead(code: number) {
        status = code;
      },
      end() {},
    };
    assert.equal(route.handle(req as unknown as http.IncomingMessage, res as unknown as http.ServerResponse), true);
    return status;
  };
  for (let n = 0; n < 30; n += 1) assert.notEqual(tryOne(n), 429);
  assert.equal(tryOne(30), 429);
  assert.equal(opened, 30, "the thirty-first try never reaches the module");
});
