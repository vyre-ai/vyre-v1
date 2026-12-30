import test from "node:test";
import assert from "node:assert/strict";
import { shownRole } from "./seat.ts";

test("a person with several roles is shown the strongest one, whatever order they were given in", () => {
  assert.equal(shownRole(["Member", "Admin"]), "Admin");
  assert.equal(shownRole(["Admin", "Owner"]), "Owner");
  assert.equal(shownRole(["Developer", "Member"]), "Developer");
  assert.equal(shownRole([]), "member");
});
