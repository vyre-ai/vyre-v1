// @tsx
// A project's channel and folder are ids the system keeps: no list, card or table shows them to a person.
import test from "node:test";
import assert from "node:assert/strict";
import { columnsOf } from "../table/model.ts";
import { cardFields } from "../views-a/model.ts";
import type { TypeDef } from "../table/model.ts";

const DEF = {
  key: "project",
  titleField: "title",
  fields: [
    { key: "title", type: "text", label: "Name" },
    { key: "lead", type: "person", label: "Lead" },
    { key: "note", type: "text", label: "Note" },
    { key: "channel", type: "text", label: "Channel", writeOnlyBy: ["projects.create"] },
    { key: "folder", type: "text", label: "Folder", writeOnlyBy: ["projects.create"] },
    { key: "updated", type: "datetime", label: "Updated", writeOnlyBy: ["projects.post_update"] },
  ],
} as unknown as TypeDef;

test("a row and a card never show a channel or folder id, and keep what a person reads", () => {
  const keys = cardFields(DEF, [], null, 24).map((f) => f.key);
  assert.deepEqual(keys, ["lead", "updated", "note"]);
});

test("the table has no column for them either", () => {
  const keys = columnsOf(DEF, []).map((c) => c.field.key);
  assert.deepEqual(keys, ["title", "lead", "note", "updated"]);
});
