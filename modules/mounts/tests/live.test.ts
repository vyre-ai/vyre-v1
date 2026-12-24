// Lane L4 goes live (P-L4_LIVE): the mounts handler table equals the frozen manifest, capability for capability, so the loader finds a handler for every one and none is left over.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { handlers } from "../impl.ts";

const mine = registry.capabilities
  .filter((c) => c.module === "mounts")
  .map((c) => c.name)
  .sort();

test("mounts live: the handler map equals the manifest's 33 capabilities", () => {
  assert.equal(mine.length, 33); // 27, then the six mounts.database_* (a connected database in Files); 27 was 26, then mounts.sheet_tabs (the tabs of a Google Sheet); 26 was 24, then mounts.engine_folders (the folders a CLI engine may work in, l-openweb), then mounts.resolve (settle a file that changed at the provider)
  assert.deepEqual(Object.keys(handlers).sort(), mine);
  for (const name of mine)
    assert.equal(typeof (handlers as Record<string, unknown>)[name], "function", `${name} has a handler function`);
});
