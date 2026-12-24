// Who holds a chat after the computer slept: the saved holds and the ones in memory answer the same.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeases, LEASE_TTL_MS } from "../../../agent/src/turn-engine/index.ts";
import { harness } from "../fixtures/harness.ts";
import { sqlLeases } from "../projections.ts";

for (const [name, make] of [
  ["saved", () => sqlLeases(harness().ctx.db)],
  ["in memory", () => createMemoryLeases()],
] as const) {
  const late = LEASE_TTL_MS * 10;

  test(`${name}: a hold that ran out is still its holder's when nobody took it`, () => {
    const l = make();
    l.acquire("T", "host:a", 0);
    assert.equal(l.get("T", late), null, "it ran out");
    assert.equal(l.renew("T", "host:a", late), true);
    assert.equal(l.get("T", late)?.holder, "host:a");
    assert.equal(l.acquire("T", "host:b", late + 1), null, "and it keeps others out again");
  });

  test(`${name}: a hold another server took is gone, also after that one ran out or was given back`, () => {
    const l = make();
    l.acquire("T", "host:a", 0);
    assert.ok(l.acquire("T", "host:b", late), "free for another once it ran out");
    assert.equal(l.renew("T", "host:a", late), false);
    assert.equal(l.renew("T", "host:a", late * 2), false, "ran out");
    l.release("T", "host:b");
    assert.equal(l.renew("T", "host:a", late * 2), false, "given back");
  });
}
