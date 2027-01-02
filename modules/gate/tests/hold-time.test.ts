import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, inChatHarness as harness } from "../fixtures/db.ts";
import { alice, bob } from "../fixtures/seed.ts";
import { holdSeconds } from "../handlers/hold-time.ts";
import type { GateCtx } from "../projections.ts";

test("an ask is held 5 seconds, also a send or a delete, or the person's own seconds, never under 3 and with no longest", async () => {
  const h = harness();
  const set = (input: Record<string, unknown>, who = alice) => h.call("gate.hold_time.set", input, who as never);
  const times = async (who = alice) => ((await h.call("gate.hold_time.list", {}, who as never)) as { times: { cap: string; seconds: number }[] }).times.map((t) => [t.cap, t.seconds]);
  await set({ cap: "sites.publish", seconds: 3 });
  await set({ cap: "sites.publish", seconds: 600 });
  assert.deepEqual(await times(), [["sites.publish", 600]]);
  assert.deepEqual(await times(bob), []);
  await assert.rejects(set({ cap: "sites.publish", seconds: 2 }), (e) => codeOf(e) === "validation.bad_input");
  assert.deepEqual(await times(), [["sites.publish", 600]]);
  const ctx = h.ctxFor("gate.hold_time.set", alice as never) as GateCtx;
  assert.equal(holdSeconds(ctx, alice.id, "sites.publish"), 600);
  assert.equal(holdSeconds(ctx, bob.id, "sites.publish"), 5);
  assert.equal(holdSeconds(ctx, alice.id, "mail.send"), 5);
  assert.equal(holdSeconds(ctx, alice.id, "files.delete"), 5);
  await set({ cap: "mail.send", seconds: 86_400 });
  assert.equal(holdSeconds(ctx, alice.id, "mail.send"), 86_400);
  await set({ cap: "sites.publish" });
  assert.equal(holdSeconds(ctx, alice.id, "sites.publish"), 5);
});
