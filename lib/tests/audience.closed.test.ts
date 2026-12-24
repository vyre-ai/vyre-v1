import assert from "node:assert/strict";
import test from "node:test";
import { chatAudience, mayBeClosed } from "../audience.ts";

test("a chat that can no longer be looked up counts as closed, not as everybody's", async () => {
  const gone = await chatAudience(async () => undefined, "thr_gone");
  assert.equal(mayBeClosed(gone, "usr_mia"), true);
});

test("a chat of one person alone is free, one with another reader is not, a public channel holds nothing closed", () => {
  assert.equal(mayBeClosed({ space: false, people: ["usr_mia"] }, "usr_mia"), false);
  assert.equal(mayBeClosed({ space: false, people: ["usr_mia", "usr_noah"] }, "usr_mia"), true);
  assert.equal(mayBeClosed({ space: false, people: ["usr_mia"], invite: true }, "usr_mia"), true, "a closed channel, also with one person in it");
  assert.equal(mayBeClosed({ space: true, people: [], channel: "chn_open" }, "usr_mia"), false);
});
