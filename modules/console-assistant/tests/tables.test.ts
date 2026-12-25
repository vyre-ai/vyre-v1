// The Console's assistant calls the two table tools as the person, whatever list they stand in.
import test from "node:test";
import assert from "node:assert/strict";
import { engineerCaps } from "../projections.ts";

test("the assistant reaches the plan of a table change, the change itself and the change card", () => {
  const reach = new Set(engineerCaps().map((c) => c.name));
  for (const n of ["schema.diff", "schema.apply", "console.diff_propose"]) assert.ok(reach.has(n), `the assistant calls ${n} as the person`);
});
