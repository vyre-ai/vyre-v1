import test from "node:test";
import assert from "node:assert/strict";
import { halfMadeFor } from "./half-made.ts";

const world = (owner: string | null, asPerson = true) => {
  const calls: unknown[][] = [];
  const h = halfMadeFor({
    db: { all: (_: string, key: string) => (key === "agent:agt_1" ? [{ id: "fld_1" }] : []) },
    access: () => ({ allResources: () => [{ id: "fld_1", type: "folder", owner_id: owner }] }),
    ...(asPerson ? { asPerson: async (...a: unknown[]) => void calls.push(a) } : {}),
  } as never);
  return { h, calls };
};

test("the leftover goes to the Trash as the person it belongs to", async () => {
  const { h, calls } = world("usr_noah");
  assert.equal(h.folderOf("agt_1"), "fld_1");
  assert.equal(h.folderOf("agt_2"), undefined);
  await h.trash("fld_1");
  assert.deepEqual(calls, [["files.folder.delete", { folderId: "fld_1" }, "usr_noah"]]);
});

test("a folder that belongs to no person is left alone, and it is said", async () => {
  for (const w of [world(null), world("agt_9"), world("usr_noah", false)]) {
    await assert.rejects(w.h.trash("fld_1"));
    assert.deepEqual(w.calls, []);
  }
});
