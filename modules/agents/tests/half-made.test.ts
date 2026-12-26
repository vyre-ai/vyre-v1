// The leftover of a create that was cut goes to the Trash, and one that will not go is tried again.
import test from "node:test";
import assert from "node:assert/strict";
import { ensure } from "../projections.ts";
import { oneAtATime, startsMaking, sweepHalfMade } from "../handlers/half-made.ts";
import { harness } from "../fixtures/harness.ts";

const cut = (folders: Record<string, string>) => {
  const hn = harness();
  ensure(hn.ctx.db);
  const trashed: string[] = [];
  const at = { refuses: false };
  hn.ctx.halfMade = {
    folderOf: (id) => folders[id],
    trash: async (id) => {
      if (at.refuses) throw new Error("refused");
      trashed.push(id);
    },
  };
  return { hn, trashed, at, notes: () => hn.rows("SELECT key FROM agents_meta WHERE key LIKE 'making:%'").length };
};

test("a leftover is put in the Trash once; one that will not go keeps its note and is tried again", async () => {
  const { hn, trashed, at, notes } = cut({ agt_cut: "fld_cut" });
  startsMaking(hn.ctx, "agt_cut", "Halfway");
  at.refuses = true;
  await sweepHalfMade(hn.ctx);
  assert.equal(notes(), 1);
  at.refuses = false;
  await sweepHalfMade(hn.ctx);
  await sweepHalfMade(hn.ctx);
  assert.deepEqual(trashed, ["fld_cut"]);
  assert.equal(notes(), 0);
});

test("a create that is still running keeps its folder, and one that never made a folder leaves nothing behind", async () => {
  const { hn, trashed, notes } = cut({ agt_now: "fld_now" });
  await oneAtATime(hn.ctx, "Now", async () => {
    startsMaking(hn.ctx, "agt_now", "Now");
    await sweepHalfMade(hn.ctx);
    assert.deepEqual(trashed, []);
    assert.equal(notes(), 1);
  });
  hn.ctx.db.run("DELETE FROM agents_meta WHERE key LIKE 'making:%'");
  startsMaking(hn.ctx, "agt_none", "None");
  await sweepHalfMade(hn.ctx);
  assert.deepEqual(trashed, []);
  assert.equal(notes(), 0);
});
