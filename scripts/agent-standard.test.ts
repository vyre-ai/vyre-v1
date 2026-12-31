// The count for the agent standard (ticket 720) must call a gap a gap: each rule is shown one action that holds and one that does not.
import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error a plain script with no types of its own
import { areaOf, combine, count, deadEnds, guard, report } from "./agent-standard.mjs";
import { fileURLToPath } from "node:url";

test("rule 2: something that makes a thing and says nothing about which one does not hold", () => {
  const make = { name: "notes.create", effects: "write", output: { properties: { ok: {} } } };
  assert.match(combine(make, {}), /returns nothing that names it/);
  assert.equal(combine({ ...make, output: { properties: { noteId: {} } } }, {}), null);
  assert.equal(combine({ ...make, effects: "read" }, {}), null);
});

test("rule 5: a delete with no gate and no written reason does not hold", () => {
  const cap = { name: "notes.delete", effects: "write" };
  const none = { none: {}, unreviewed: [] };
  assert.match(guard(cap, none), /no gate/);
  assert.equal(guard({ ...cap, gate: { act: "delete" } }, none), null);
  assert.equal(guard(cap, { none: { "notes.delete": "a note comes back from Trash" }, unreviewed: [] }), null);
  assert.match(guard(cap, { none: {}, unreviewed: ["notes.delete"] }), /nobody has decided/);
});

test("rule 3: a refusal that only states a rule is found, one that names a next step is not", () => {
  const found = deadEnds('raise(ctx, "permission.no_grant", "Only an admin does that here");\nfail("validation.bad_input", "That is too long. Shorten it");');
  assert.deepEqual(found.map((r: { ok: boolean }) => r.ok), [false, true]);
});

test("the whole product is counted, into named areas, with a table for each", () => {
  const counted = count(fileURLToPath(new URL("..", import.meta.url)));
  assert.ok(counted.actions.length > 1000);
  assert.equal(areaOf("chat"), "Chats");
  for (const name of ["threads.delete", "threads.restore", "threads.leave"])
    assert.equal(counted.actions.find((a: { name: string }) => a.name === name)?.reach, null, `${name}: an agent reaches it`);
  assert.match(report(counted), /\| Chats \|/);
});
