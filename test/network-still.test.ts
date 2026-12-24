// The helper that keeps a real container from breaking a walk's page load (test/support/network-still.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { networkStill, onlyNetworkChanged } from "./support/network-still.ts";

const CHANGED = "20:15:33.298 request failed GET /_expo/index.js net::ERR_NETWORK_CHANGED";

test("only a network change is a reason to load the page again", () => {
  assert.equal(onlyNetworkChanged([CHANGED, "console Failed to load resource: net::ERR_NETWORK_CHANGED"], []), true);
  assert.equal(onlyNetworkChanged([CHANGED, "20:15:33.1 request failed GET /a net::ERR_ABORTED"], []), true);
  assert.equal(onlyNetworkChanged([], []), false, "nothing was lost: the app itself did not draw");
  assert.equal(onlyNetworkChanged([CHANGED, "20:15:33.1 request failed GET /a net::ERR_CONNECTION_RESET"], []), false);
  assert.equal(onlyNetworkChanged([CHANGED, "502 /v1/spaces.get"], []), false, "a server error");
  assert.equal(onlyNetworkChanged([CHANGED], ["x is not a function"]), false, "an error of the page's code");
  assert.equal(onlyNetworkChanged([CHANGED], ["__d is not defined"]), true, "a script that arrived misses a lost one");
  assert.equal(onlyNetworkChanged([], ["__d is not defined"]), false, "nothing was lost");
});

test("it waits for the network to be still, and gives up on one that never is", async () => {
  let reads = 0;
  const settles = (): string => String(Math.min(reads++, 4));
  assert.equal(await networkStill({ read: settles, stillMs: 120, maxMs: 5_000 }), true);
  assert.ok(reads > 5, "it went on past the last change");
  assert.equal(await networkStill({ read: () => String(reads++), stillMs: 120, maxMs: 300 }), false);
});
