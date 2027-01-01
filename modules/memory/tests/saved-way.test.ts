// The steps an agent saved for a task it had no ready tool for (engine rule, 146) are found when the same thing is asked again.
import test from "node:test";
import assert from "node:assert/strict";
import { search } from "../handlers/facts.ts";
import { remember } from "../handlers/tools.ts";
import { harness } from "../fixtures/harness.ts";

test("a way saved once is found when the same thing is asked again", async () => {
  const h = harness();
  await remember(h.ctx, { text: "How to get the train times to Surat Thani: open the railway site in the browser and read the southern line table.", threadId: "thr_1" });
  const out = await search(h.ctx, { q: "train times to Surat Thani" });
  assert.match(JSON.stringify(out), /read the southern line table/);
});
