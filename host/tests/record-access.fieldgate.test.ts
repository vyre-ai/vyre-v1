// The field rule of records.get, asked for one record by the readers that show what a record's events carried (the event log, an Automation's trigger): fieldGate. It is the same rule: a field the grant
// hides is not in it, and neither is a field above the label ceiling of the AI provider the answer goes to (24 Nov 2026). Labels of a type are read once per call when the caller keeps them.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot } from "../../kernel/src/authorize/index.ts";
import type { Store, StoredRecord } from "../../kernel/src/store/types.ts";
import { createRecordAccess } from "../src/daemon/record-access.ts";

type Gate = (key: string) => boolean;

function fixture() {
  const snapshot = new AccessSnapshot();
  snapshot.putPrincipal({ id: "reader", kind: "person", status: "active" });
  snapshot.putRole({ id: "role", clearance: 3, perms: [] });
  snapshot.addPrincipalRole({ holder: "reader", role: "role" });
  snapshot.putResource({ id: "type", type: "record_type", parent_id: null, label: 0, owner_id: null, holds: 0 });
  snapshot.putResource({ id: "row", type: "record", parent_id: "type", label: 0, owner_id: null, holds: 0 });
  snapshot.putGrant({
    id: "grant",
    subject_kind: "actor",
    subject_id: "reader",
    resource_type: "record_type",
    resource_id: "type",
    level: "view",
    conditions: { hiddenFields: ["secret"] },
  });
  const row: StoredRecord = {
    id: "row",
    type: "type",
    version: 1,
    data: { name: "Visible", notes: "Confidential note", secret: "Hidden" },
    created_at: 1,
    updated_at: 1,
  };
  let typeReads = 0;
  const types = [
    {
      name: "type",
      fields: [
        { name: "name", kind: "text" },
        { name: "notes", kind: "text", sensitivity: "confidential" },
        { name: "secret", kind: "text" },
        { name: "sum", kind: "formula" },
      ],
    },
  ];
  // what the store keeps beside a record: here a formula that was made from the hidden field
  const side = { type: "type", id: "row", field: "sum", value: "1", inputs: '["type.secret"]', kind: "formula" };
  const rows = { all: (sql: string, ...a: unknown[]) => (!a.includes("row") ? [] : sql.includes("records_computed") ? [side] : [{ id: "row", data: JSON.stringify(row.data) }]) };
  let fresh = true;
  const store = {
    types: async () => {
      typeReads++;
      return types;
    },
    typesSnapshot: () => types,
    get: async () => row,
  } as unknown as Store;
  const guard = createRecordAccess({ store: () => store, snapshot: () => snapshot, now: () => 1, fresh: () => fresh, rows });
  return { snapshot, guard, reads: () => typeReads, stale: () => (fresh = false) };
}

test("fieldGate: a field the grant hides is not visible, the others are, and a record the reader may not see has no gate", async () => {
  const f = fixture();
  const gate = await f.guard.fieldGate({ principal: "reader" }, "type", "row", "t");
  assert.ok(gate);
  assert.equal((gate as Gate)("name"), true);
  assert.equal((gate as Gate)("notes"), true);
  assert.equal((gate as Gate)("secret"), false, "the grant hides it");
  assert.equal((gate as Gate)("not_a_field"), false, "a field the type does not label is not shown");
  assert.equal(await f.guard.fieldGate({ principal: "stranger" }, "type", "row", "t"), null);
});

test("fieldGate: the label ceiling of the provider the answer goes to applies, as it does to records.get", async () => {
  const f = fixture();
  f.snapshot.setPolicies([{ key: "p1", kind: "provider_label", allow: { cloud: 1 } }]);
  const plain = await f.guard.fieldGate({ principal: "reader" }, "type", "row", "t");
  assert.equal((plain as Gate)("notes"), true, "to the person themselves a confidential field is theirs");
  const cloud = await f.guard.fieldGate({ principal: "reader", provider: "cloud" }, "type", "row", "t");
  assert.equal((cloud as Gate)("name"), true);
  assert.equal((cloud as Gate)("notes"), false, "a confidential field does not go to a provider cleared for internal");
});

test("fieldGate: the labels of a type are read once for a call that keeps them", async () => {
  const f = fixture();
  const kept = new Map<string, Readonly<Record<string, number>>>();
  for (let i = 0; i < 5; i++) await f.guard.fieldGate({ principal: "reader" }, "type", "row", "t", kept);
  assert.equal(f.reads(), 1, "one read of the schema for five records of one type");
  await f.guard.fieldGate({ principal: "reader" }, "type", "row", "t");
  assert.equal(f.reads(), 2, "without the cache each call reads it");
});

// ---- a record the access snapshot does not know yet, and a trashed one

function lateFixture(learnsAfter: number) {
  const snapshot = new AccessSnapshot();
  snapshot.putPrincipal({ id: "reader", kind: "person", status: "active" });
  snapshot.putRole({ id: "role", clearance: 3, perms: [] });
  snapshot.addPrincipalRole({ holder: "reader", role: "role" });
  snapshot.putResource({ id: "type", type: "record_type", parent_id: null, label: 0, owner_id: null, holds: 0 });
  snapshot.putGrant({
    id: "grant",
    subject_kind: "actor",
    subject_id: "reader",
    resource_type: "record_type",
    resource_id: "type",
    level: "view",
    conditions: { hiddenFields: ["secret"] },
  });
  let refreshes = 0;
  const trashed = { on: false };
  const row = { id: "row", type: "type", version: 1, data: { name: "N", secret: "S" }, created_at: 1, updated_at: 1 };
  const store = {
    types: async () => [
      {
        name: "type",
        fields: [
          { name: "name", kind: "text" },
          { name: "secret", kind: "text" },
        ],
      },
    ],
    get: async (_t: string, _i: string, opts?: { include_deleted?: boolean }) =>
      trashed.on && opts?.include_deleted !== true ? null : row,
  } as unknown as Store;
  const guard = createRecordAccess({
    store: () => store,
    snapshot: () => snapshot,
    now: () => 1,
    fresh: () => true,
    settleMs: [0, 0],
    refresh: async () => {
      refreshes++;
      // the access entry of the record is folded a moment after the store has the record
      if (refreshes >= learnsAfter)
        snapshot.putResource({ id: "row", type: "record", parent_id: "type", label: 0, owner_id: null, holds: 0 });
    },
  });
  return { guard, trashed, refreshes: () => refreshes, snapshot };
}

test("fieldGate: a record the snapshot learns a moment late is waited for and judged; one it never learns is 'later', not 'not visible'", async () => {
  const late = lateFixture(2);
  const gate = await late.guard.fieldGate({ principal: "reader" }, "type", "row", "t");
  assert.equal(typeof gate, "function", "after the wait the record is judged");
  assert.equal((gate as (k: string) => boolean)("name"), true);
  assert.equal((gate as (k: string) => boolean)("secret"), false);
  const never = lateFixture(Infinity);
  assert.equal(await never.guard.fieldGate({ principal: "reader" }, "type", "row", "t"), "later");
  const nowait = lateFixture(1);
  assert.equal(
    await nowait.guard.fieldGate({ principal: "reader" }, "type", "row", "t", undefined, { settle: false }),
    "later",
  );
  assert.equal(nowait.refreshes(), 0, "a reader that cannot wait does not ask the snapshot to refresh");
});

test("fieldGate: a deletion's record is judged on the kept row, and only when asked for as a trashed one", async () => {
  const f = lateFixture(1);
  f.trashed.on = true;
  assert.equal(
    await f.guard.fieldGate({ principal: "reader" }, "type", "row", "t"),
    null,
    "a trashed row is not a live one",
  );
  const gate = await f.guard.fieldGate({ principal: "reader" }, "type", "row", "t", undefined, { deleted: true });
  assert.equal(typeof gate, "function");
  assert.equal((gate as (k: string) => boolean)("name"), true);
  assert.equal((gate as (k: string) => boolean)("secret"), false);
  assert.equal(
    await f.guard.fieldGate({ principal: "stranger" }, "type", "row", "t", undefined, { deleted: true }),
    null,
    "a person who could not see the record is not told of its deletion",
  );
});

test("opensFields: everybody who gets the words must see each field that was read, and a value made from a hidden field is hidden too", () => {
  const f = fixture();
  const opens = (fields: string[], who = "reader", only = false) => f.guard.opensFields(who, "row", fields, only);
  assert.equal(opens(["name", "notes"]), true);
  assert.equal(opens(["name", "secret"]), false, "the grant hides it");
  assert.equal(opens(["sum"]), false, "it was made from a hidden field");
  assert.equal(opens(["*"]), false, "all of them, and one is hidden");
  assert.equal(opens(["gone"]), false, "a field the type does not know");
  assert.equal(opens([]), true, "the record itself, nothing in it");
  assert.equal(opens(["name"], "stranger"), false, "the record is closed");
});

test("opensFields: for words that go back into the record, whoever may not open it is no question, and whoever may still is", () => {
  const f = fixture();
  assert.equal(f.guard.opensFields("stranger", "row", ["secret"], true), true);
  assert.equal(f.guard.opensFields("reader", "row", ["secret"], true), false);
  assert.equal(f.guard.opensFields("stranger", "no_such_row", ["secret"], true), false, "a record nobody can look at is not known, so no");
  f.stale();
  assert.equal(f.guard.opensFields("stranger", "row", ["secret"], true), false, "who may open what is being read again");
  assert.equal(f.guard.opensFields("reader", "row", ["name"]), false);
});

test("nothingMissing: a hidden field, one marked above what the person may see, and a value made from a hidden field are each missing, unless nobody it was read for sees them", () => {
  const f = fixture();
  const person = (id: string, clearance: number, conditions: Record<string, unknown> = {}): void => {
    f.snapshot.putRole({ id: `role_${id}`, clearance, perms: [] });
    f.snapshot.putPrincipal({ id, kind: "person", status: "active" });
    f.snapshot.addPrincipalRole({ holder: id, role: `role_${id}` });
    f.snapshot.putGrant({ id: `grant_${id}`, subject_kind: "actor", subject_id: id, resource_type: "record_type", resource_id: "type", level: "view", conditions });
  };
  person("all", 3);
  person("low", 1);
  person("no_notes", 3, { hiddenFields: ["notes"] });
  const whole = (people: string[], askers: string[] = ["all"], id = "row"): boolean => f.guard.nothingMissing(people, id, askers);
  assert.equal(whole(["all"]), true);
  assert.equal(whole(["all", "reader"]), false, "a field is hidden from one of them");
  assert.equal(whole(["low"]), false, "the notes are marked confidential");
  assert.equal(whole(["stranger"]), true, "who can not open it at all is the other question");
  assert.equal(whole(["reader"], ["reader"]), true, "the one it was read for does not see it either");
  assert.equal(whole(["reader"], ["no_notes"]), false, "that one saw another field");
  assert.equal(whole(["reader"], ["reader", "all"]), false, "read for two, and one of them sees it");
  assert.equal(whole(["reader"], []), false, "nobody known it was read for: every field counts");
  const since = (then: Record<string, string[]>): boolean => f.guard.nothingMissing(["reader"], "row", ["reader"], then);
  assert.equal(since({ reader: [] }), false, "hidden from the reader only after it was read for them");
  assert.equal(since({ reader: f.guard.unseenBy("reader", "row")! }), true, "hidden from them then too: the agent never read it");
  assert.equal(since({ all: [] }), true, "what somebody else saw then says nothing about the reader");
  assert.equal(whole(["all"], ["all"], "no_such_row"), false, "a record nobody can look at");
  f.stale();
  assert.equal(whole(["all"]), false, "who may open what is being read again");
});

test("nothingMissing: a value made from a hidden field is missing by itself", () => {
  const f = fixture();
  f.snapshot.putGrant({ id: "grant_2", subject_kind: "actor", subject_id: "sums", resource_type: "record_type", resource_id: "type", level: "view", conditions: { hiddenFields: ["name"] } });
  f.snapshot.putPrincipal({ id: "sums", kind: "person", status: "active" });
  f.snapshot.addPrincipalRole({ holder: "sums", role: "role" });
  // read for somebody who lacks the secret field but would see a sum made from the name alone
  assert.equal(f.guard.opensFields("sums", "row", ["sum"]), true);
  assert.equal(f.guard.nothingMissing(["reader"], "row", ["sums"]), false);
});
