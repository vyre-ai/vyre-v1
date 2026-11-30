// The Space fingerprint is shown quietly in Settings > This device, in groups of four (#933).
import test from "node:test";
import assert from "node:assert/strict";
import { spacedFingerprint } from "./SpaceFingerprint.tsx";

test("the fingerprint is read in groups of four, and an empty one stays empty", () => {
  assert.equal(spacedFingerprint("abcd1234ef567890"), "abcd 1234 ef56 7890");
  assert.equal(spacedFingerprint("abcdef"), "abcd ef");
  assert.equal(spacedFingerprint(""), "");
});
