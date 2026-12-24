// The answer to "may this be deleted for good?": what is held, by itself or by something it is under, and who an Owner's override lets through.
// @reads /modules/governance/handlers/on-hold.ts /packages/contracts/src/legal-hold.ts
import test from "node:test";
import assert from "node:assert/strict";
import { onHoldAmong, withHoldsSetAside } from "../handlers/on-hold.ts";
import { heldAmong, refuseHeld } from "../../../packages/contracts/src/legal-hold.ts";

type Asker = Parameters<typeof onHoldAmong>[0];
const asker = (traceId: string, id: string, kind = "person", holds: string[] = ["fil_held"]): Asker =>
  ({
    trace: { traceId, spanId: "1".repeat(16) },
    principal: { kind, id },
    db: { all: (sql: string) => (sql.includes("governance_hold") ? holds.map((targetId) => ({ targetId })) : []), run: () => ({ changes: 0 }), exec: () => undefined },
  }) as unknown as Asker;
const ask = (ctx: Asker) => onHoldAmong(ctx, { items: [{ id: "fil_held" }, { id: "fil_free" }] });

test("held by itself or by anything it is under, and nothing else", () => {
  const ctx = asker("a".repeat(32), "usr_olivia", "person", ["fld_top"]);
  assert.deepEqual(onHoldAmong(ctx, { items: [{ id: "fil_1", under: ["fld_in", "fld_top"] }, { id: "fil_2", under: ["fld_other"] }, { id: "fld_top" }] }), {
    held: ["fil_1", "fld_top"],
    overridden: false,
  });
});

test("an override lets through the Owner's own erase only: not another call, and not somebody who copied its trace", async () => {
  const trace = "a".repeat(32);
  const owner = asker(trace, "usr_olivia");
  await withHoldsSetAside(owner, async () => {
    assert.deepEqual(ask(owner), { held: [], overridden: true });
    assert.deepEqual(ask(asker("b".repeat(32), "usr_olivia")).held, ["fil_held"], "another call of the Owner");
    assert.deepEqual(ask(asker(trace, "usr_adam")).held, ["fil_held"], "an Admin with the same trace");
    assert.deepEqual(ask(asker(trace, "usr_olivia", "agent")).held, ["fil_held"], "an agent under the same id");
  });
  assert.deepEqual(ask(owner).held, ["fil_held"], "over when the erase is over");
  await assert.rejects(withHoldsSetAside(owner, async () => Promise.reject(new Error("stopped"))));
  assert.deepEqual(ask(owner).held, ["fil_held"], "and also when it failed half way");
});

test("an answer that cannot be read stops the delete; only a server without holds at all lets it go on", async () => {
  const ctx = (call: () => Promise<unknown>) => ({ trace: { traceId: "a".repeat(32), spanId: "1".repeat(16) }, call }) as unknown as Parameters<typeof heldAmong>[0];
  for (const bad of [null, undefined, {}, { held: "none" }]) await assert.rejects(refuseHeld(ctx(async () => bad), [{ id: "fil_1" }], "file"), /could not be read/);
  await assert.rejects(refuseHeld(ctx(async () => Promise.reject(new Error("busy"))), [{ id: "fil_1" }], "file"), /busy/);
  await assert.rejects(refuseHeld(ctx(async () => ({ held: ["fil_1"], overridden: false })), [{ id: "fil_1" }], "file"), /This file is on legal hold/);
  await refuseHeld(ctx(async () => ({ held: [], overridden: false })), [{ id: "fil_1" }], "file");
});
