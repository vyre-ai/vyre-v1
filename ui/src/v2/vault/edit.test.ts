// Edit on an item: rename it, add a field, remove a field. A typed value is never in the page's markup, and nothing is removed without a yes.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { jobRig, type RigOptions } from "./jobrig.ts";
import { DataError } from "../provider/types.ts";

const VALUE = "hunter2-" + "Q".repeat(12);
const TWO = [{ key: "username", secret: false }, { key: "password", secret: true }];
async function opened(o: RigOptions = {}) {
  const r = await jobRig({ fields: TWO, answer: (a) => (a.startsWith("vault.rename") || a.startsWith("vault.field") ? { ok: true } : undefined), ...o });
  await r.press("toggle", "stripe");
  return r;
}

test("Edit is offered only to someone who may change the item", async () => {
  const yes = await opened();
  assert.ok(yes.el.has("edit", "stripe"));
  const no = await opened({ may: { reveal: true, change: false, delete: false } });
  assert.ok(!no.el.has("edit", "stripe"));
});

test("renaming sends the new name and says what stays", async () => {
  const r = await opened();
  await r.press("edit", "stripe");
  assert.match(r.el.text, /Agents and automations that use it keep working\./);
  r.el.type({ e: "name", id: "stripe" }, "Billing key");
  await r.press("rename", "stripe");
  assert.deepEqual(r.sent(), [{ a: "vault.rename", input: { id: "stripe", name: "Billing key" } }]);
  assert.match(r.el.text, /Renamed\./);
});

test("an empty name is not sent", async () => {
  const r = await opened();
  await r.press("edit", "stripe");
  r.el.type({ e: "name", id: "stripe" }, "   ");
  await r.press("rename", "stripe");
  assert.equal(r.sent().length, 0);
  assert.match(r.el.text, /Type a name first\./);
});

test("what the server refuses is said in its own words, and the form stays", async () => {
  const r = await opened({ answer: (a) => { if (a === "vault.rename") throw new DataError("This folder already has an item with that name."); return undefined; } });
  await r.press("edit", "stripe");
  r.el.type({ e: "name", id: "stripe" }, "Taken");
  await r.press("rename", "stripe");
  assert.match(r.el.text, /This folder already has an item with that name\./);
  assert.ok(r.el.has("rename", "stripe"));
});

test("adding a field sends its name and value, and the value is never in the markup", async () => {
  const r = await opened();
  await r.press("edit", "stripe");
  r.el.type({ e: "key", id: "stripe" }, "api_secret");
  r.el.type({ e: "value", id: "stripe" }, VALUE);
  assert.ok(!r.el.innerHTML.includes(VALUE));
  await r.press("edit", "other");
  assert.ok(!r.el.innerHTML.includes(VALUE));
  await r.press("fieldadd", "stripe");
  assert.deepEqual(r.sent(), [{ a: "vault.field.add", input: { id: "stripe", field: "api_secret", value: VALUE } }]);
  assert.ok(!r.el.innerHTML.includes(VALUE));
});

test("a field name already there is refused here, so adding never writes over a value", async () => {
  const r = await opened();
  await r.press("edit", "stripe");
  r.el.type({ e: "key", id: "stripe" }, "password");
  r.el.type({ e: "value", id: "stripe" }, VALUE);
  await r.press("fieldadd", "stripe");
  assert.equal(r.sent().length, 0);
  assert.match(r.el.text, /There is already a field called password\./);
  r.el.type({ e: "key", id: "stripe" }, "two words");
  await r.press("fieldadd", "stripe");
  assert.equal(r.sent().length, 0);
  assert.match(r.el.text, /Start the field name with a letter/);
});

test("removing a field says what will happen and waits for a yes", async () => {
  const r = await opened();
  await r.press("edit", "stripe");
  await r.press("fielddrop", "stripe", "password");
  assert.match(r.el.text, /Remove password from .+\? Its value is removed and whatever uses it stops working\./);
  assert.equal(r.sent().length, 0);
  await r.press("fieldkeep", "stripe");
  assert.doesNotMatch(r.el.text, /Its value is removed/);
  await r.press("fielddrop", "stripe", "password");
  await r.press("fieldyes", "stripe");
  assert.deepEqual(r.sent(), [{ a: "vault.field.remove", input: { id: "stripe", field: "password" } }]);
});

test("the last field cannot be removed", async () => {
  const r = await opened({ fields: [{ key: "password", secret: true }] });
  await r.press("edit", "stripe");
  assert.ok(!r.el.has("fielddrop", "stripe"));
});

test("Done closes the form and forgets what was typed", async () => {
  const r = await opened();
  await r.press("edit", "stripe");
  r.el.type({ e: "value", id: "stripe" }, VALUE);
  await r.press("editdone", "stripe");
  assert.ok(!r.el.has("rename", "stripe"));
  await r.press("edit", "stripe");
  r.el.type({ e: "key", id: "stripe" }, "api_secret");
  await r.press("fieldadd", "stripe");
  assert.equal(r.sent().length, 0);
  assert.match(r.el.text, /Type a value first\./);
});
