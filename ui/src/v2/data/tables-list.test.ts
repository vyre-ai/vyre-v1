// The list of tables says only what is so: a built-in table with nothing in it is left out (agents are not kept as records, so it always read 0),
// and a table kept in Vyre does not repeat where it lives and its state on every line.
import test from "node:test";
import assert from "node:assert/strict";
import { maps } from "./live.ts";
import type { ListItem } from "./queries.ts";

const type = (key: string, plural: string, o: Record<string, unknown> = {}) => ({ key, title: plural, plural, rowCount: 0, system: false, ...o });
const list = (types: object[]): ListItem[] => maps.get["data.list"]!.out({ types }, {}) as ListItem[];

test("a built-in table with no rows is not listed; one with rows is, and so is an empty table of the company", () => {
  const got = list([type("agent", "Agents", { system: true }), type("task", "Tasks", { system: true, rowCount: 48 }), type("company", "Companies")]);
  assert.deepEqual(got.map((x) => x.name), ["Tasks", "Companies"]);
});

test("a table kept in Vyre says nothing about where it lives or its state; a synced one names its source", () => {
  const [own, synced] = list([type("company", "Companies"), type("issue", "Issues", { syncedFrom: "GitHub" })]);
  assert.deepEqual([own!.where, own!.st], ["", ""]);
  assert.equal(synced!.where, "GitHub");
});
