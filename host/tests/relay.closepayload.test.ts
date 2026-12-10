// The close a socket ended with (code and reason) travels over the relay's end frame and back; an older peer sends and reads a plain end.
import test from "node:test";
import assert from "node:assert/strict";
import { closePayload, readClosePayload } from "../src/seams/relay.ts";

test("an application close travels as { code, reason }; a platform code or an empty reason does not break it", () => {
  const p = closePayload(4000, "replaced by a newer connection from this device");
  assert.deepEqual(readClosePayload(p), { code: 4000, reason: "replaced by a newer connection from this device" });
  assert.deepEqual(readClosePayload(closePayload(1000, "")), { code: 1000, reason: "" });
  assert.equal(closePayload(1006, "gone"), undefined, "1006 is the platform's: a plain end");
  assert.equal(closePayload(1005, ""), undefined);
  assert.equal(closePayload(1009, "too big"), undefined);
});

test("a reason is cut to 100 bytes and a payload that is not ours reads as a plain end", () => {
  const long = closePayload(4001, "x".repeat(400));
  assert.equal(readClosePayload(long)?.reason.length, 100);
  assert.equal(readClosePayload(undefined), null);
  assert.equal(readClosePayload(new Uint8Array()), null);
  assert.equal(readClosePayload(new TextEncoder().encode("not json")), null);
  assert.equal(readClosePayload(new TextEncoder().encode(JSON.stringify({ code: 1006, reason: "" }))), null);
  assert.equal(readClosePayload(new TextEncoder().encode(JSON.stringify({ code: "4000" }))), null);
  assert.equal(readClosePayload(new Uint8Array(300)), null);
});
