// Lane L3 goes live (P-L3_LIVE): the projects handler table equals the frozen manifest, capability for capability, so the loader finds a handler for every one and none is left over.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { handlers } from "../impl.ts";

const mine = registry.capabilities
  .filter((c) => c.module === "projects")
  .map((c) => c.name)
  .sort();

test("projects live: the handler map equals the manifest's 54 capabilities", () => {
  assert.equal(mine.length, 54); // the live board's get, set and broke, 48 of l-projview (with overview_doc.restore), the one l-crews added, and archive and unarchive (l-menus)
  assert.deepEqual(Object.keys(handlers).sort(), mine);
  for (const name of mine)
    assert.equal(typeof (handlers as Record<string, unknown>)[name], "function", `${name} has a handler function`);
});
