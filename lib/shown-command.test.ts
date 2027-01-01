import { test } from "node:test";
import assert from "node:assert/strict";
import { shownCommand } from "./shown-command.ts";

test("a plain command reads as typed", () => assert.equal(shownCommand({ command: "node", args: ["dist/index.js", "--port=1"] }), "node dist/index.js --port=1"));
test("every word is there however long, and a word with spaces or a new line stays one word", () => {
  const long = "x".repeat(300);
  const shown = shownCommand({ command: "sh", args: [long, "-c", "a b\nrm -rf /"] });
  assert.ok(shown === `sh ${long} -c "a b\\nrm -rf /"`, shown.slice(-40));
});
test("a sign that hides or turns text is written out", () => assert.equal(shownCommand({ command: "node", args: ["a\u202Egnp.js", ""] }), `node "a\\u202egnp.js" ""`));
