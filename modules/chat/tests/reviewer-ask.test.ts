// Which plain sentences call the reviewer, and which only talk about one.
import test from "node:test";
import assert from "node:assert/strict";
import { PLAIN_ASK } from "../../../lib/reviewer.ts";
import { namedAfterReviewer, reviewerModel } from "../handlers/reviewer-model.ts";
import type { ChatCtx } from "../projections.ts";

test("an ask for a reviewer is heard, with its model", () => {
  for (const said of ["get a reviewer for this", "Get a reviewer for this please.", "can you have a reviewer check it?", "ok, ask the reviewer to look at this", "get a reviewer", "please get a reviewer on this"])
    assert.ok(PLAIN_ASK.test(said), said);
  assert.equal(namedAfterReviewer("get a reviewer for this on Astra 6.3 please"), "Astra 6.3");
  assert.equal(namedAfterReviewer("get a reviewer on Astra 6.3."), "Astra 6.3");
  assert.equal(namedAfterReviewer("get a reviewer on this"), null);
});

test("talk about a reviewer, a no, or a task that ends with one starts nothing", () => {
  for (const said of ["do not get a reviewer for this", "how do I get a reviewer?", "write the price list and then get a reviewer", "get a reviewer from the London office for the audit", "we should have a reviewer"])
    assert.ok(!PLAIN_ASK.test(said), said);
});

test("a named model runs on the chat's account, else your own, and only then on the company's key or a colleague's", async () => {
  const account = (ref: string, mine: boolean) => ({ ref, provider: "anthropic", mine, models: [{ model: "claude-sonnet-5", available: true }] });
  const pick = async (refs: Array<[string, boolean]>, chatOn?: string) => {
    const ctx = {
      db: { all: () => [{ agentId: "agt_lead", mode: "lead" }] },
      call: async (_name: string, input: { agentId?: string }) => {
        assert.equal(input.agentId, "agt_lead");
        return { accounts: refs.map(([ref, mine]) => account(ref, mine)), parent: chatOn ? { accountRef: chatOn } : {} };
      },
      log: { warn: () => {} },
    } as unknown as ChatCtx;
    const r = await reviewerModel(ctx, "thr_1", "@Reviewer on Sonnet 5");
    return r.kind === "use" ? r.account : r.kind;
  };
  // the list is oldest first: the company's key and a colleague's account are ahead of your own
  const all: Array<[string, boolean]> = [["space", false], ["colleague", false], ["own", true]];
  assert.equal(await pick(all), "own");
  assert.equal(await pick(all, "space"), "space");
  assert.equal(await pick([["space", false], ["own", true], ["work", true]], "work"), "work");
  assert.equal(await pick([["space", false]]), "space");
});
