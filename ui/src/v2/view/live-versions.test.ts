// What the list of versions says about each one.
import assert from "node:assert/strict";
import test from "node:test";
import { versionsOf } from "./live.ts";

test("a version somebody brought back says so in words", () => {
  const rows = [{ n: 1, by: "p", at: 1, versionId: "a" }, { n: 2, by: "p", at: 2, versionId: "b", reason: "restore" }];
  assert.deepEqual(versionsOf({ versions: rows }).map((v) => v.note), ["Brought back", "Saved"]);
});
