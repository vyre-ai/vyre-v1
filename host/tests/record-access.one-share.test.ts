// Two records of one kind, and a person who misses a field on only one of them, because the other was shared with them by itself. The answer for one record must never be used for the next.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot } from "../../kernel/src/authorize/index.ts";
import type { Store } from "../../kernel/src/store/types.ts";
import { createRecordAccess } from "../src/daemon/record-access.ts";

function fixture() {
  const snapshot = new AccessSnapshot();
  snapshot.putRole({ id: "role", clearance: 3, perms: [] });
  snapshot.putResource({ id: "type", type: "record_type", parent_id: null, label: 0, owner_id: null, holds: 0 });
  for (const id of ["open", "shut"]) snapshot.putResource({ id, type: "record", parent_id: "type", label: 0, owner_id: null, holds: 0 });
  const share = (id: string, who: string, on: string, conditions: Record<string, unknown> = {}): void =>
    snapshot.putGrant({ id, subject_kind: "actor", subject_id: who, resource_type: on === "type" ? "record_type" : "record", resource_id: on, level: "view", conditions });
  for (const id of ["asker", "reader"]) {
    snapshot.putPrincipal({ id, kind: "person", status: "active" });
    snapshot.addPrincipalRole({ holder: id, role: "role" });
  }
  share("g_asker", "asker", "type");
  share("g_reader", "reader", "type", { hiddenFields: ["secret"] });
  share("g_one", "reader", "open");
  const types = [{ name: "type", fields: [{ name: "name", kind: "text" }, { name: "secret", kind: "text" }] }];
  const rows = {
    all: (sql: string, ...args: unknown[]) =>
      sql.includes("records_computed") ? [] : ["open", "shut"].filter((id) => args.includes(id)).map((id) => ({ id, data: JSON.stringify({ name: id, secret: "x" }) })),
  };
  const store = { types: async () => types, typesSnapshot: () => types } as unknown as Store;
  return createRecordAccess({ store: () => store, snapshot: () => snapshot, now: () => 1, fresh: () => true, rows });
}

for (const order of [["open", "shut"], ["shut", "open"]])
  test(`a field missing on one record of a kind is judged for that record, asked in the order ${order.join(", ")}`, () => {
    const guard = fixture();
    const whole = Object.fromEntries(order.map((id) => [id, guard.nothingMissing(["reader"], id, ["asker"])]));
    assert.deepEqual(whole, { open: true, shut: false });
    assert.deepEqual(Object.fromEntries(order.map((id) => [id, guard.unseenBy("reader", id)])), { open: [], shut: ["secret"] });
  });
