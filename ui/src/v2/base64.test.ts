// Bytes survive the trip to text and back, also a file larger than one call takes at once.
import test from "node:test";
import assert from "node:assert/strict";
import { fromBase64, toBase64 } from "./base64.ts";

test("every byte comes back, also past the size one call takes at once", () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
});
