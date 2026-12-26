// A person's arrow keys arrive as the sequences a terminal sends; tmux gets them by name, everything else as it was typed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inputParts } from "../impl.ts";

test("arrows and the like are named, in their place; the rest stays as typed", () => {
  assert.deepEqual(inputParts("ls /et\t"), [{ text: "ls /et\t" }]);
  assert.deepEqual(inputParts("\x03"), [{ text: "\x03" }]);
  assert.deepEqual(inputParts("\x1b"), [{ text: "\x1b" }]);
  assert.deepEqual(inputParts("gi\x1b[A"), [{ text: "gi" }, { key: "Up" }]);
  assert.deepEqual(inputParts("\x1b[D\x1b[3~x"), [{ key: "Left" }, { key: "DC" }, { text: "x" }]);
  assert.deepEqual(inputParts("\x1b[31m"), [{ text: "\x1b[31m" }]);
});
