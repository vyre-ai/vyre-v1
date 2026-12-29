import test from "node:test";
import assert from "node:assert/strict";
import { toPlain } from "../md.ts";

test("a preview shows the words of a link, never the id behind it", () => {
  assert.equal(toPlain("Approve it here: [[Create Rio|tsk_huj33dh07ullyn]]."), "Approve it here: Create Rio.");
  assert.equal(toPlain("Approve it here: [[tsk_huj33dh07ullyn|Create Rio]]."), "Approve it here: Create Rio.");
  assert.equal(toPlain("See [[Pricing page|the prices]] and [[Notes]]."), "See the prices and Notes.");
});
