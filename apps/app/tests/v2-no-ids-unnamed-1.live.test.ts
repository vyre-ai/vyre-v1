// No 2.0 screen shows an internal id (unnamed, half 2 of 2). See v2-no-ids-walk.test.ts.
import test from "node:test";
import { noIds } from "./v2-no-ids-walk.test.ts";

test("no 2.0 screen shows an internal id: unnamed answers, half 2", { timeout: 115_000 }, (t) =>
  noIds(t, "unnamed", 1),
);
