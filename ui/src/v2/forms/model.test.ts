// The rules of the Forms window that need no screen: what may be asked, what is sent back, the whole link, the held answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { askable, fieldsToSend, heldTask, matching, sameAsks, wholeLink } from "./model.ts";

test("only questions a public page can answer are offered", () => {
  for (const t of ["text", "longtext", "email", "number", "date", "choice", "bool"]) assert.equal(askable(t), true, t);
  for (const t of ["relation", "person", "file", "files", "rollup", "formula", "lookup", "autonumber", "created_time", "created_by", "modified_time", "modified_by", "button", "sealed", "signature", "ai"]) assert.equal(askable(t), false, t);
});

test("saving keeps what the screen does not edit: shown and hidden questions, fill-in keys, steps and order", () => {
  const before = [
    { field: "name", mode: "ask" as const, prefillKey: "n", step: 2 },
    { field: "ref", mode: "hide" as const, prefillKey: "r" },
    { field: "note", mode: "show" as const },
    { field: "phone", mode: "ask" as const },
  ];
  assert.deepEqual(fieldsToSend(before, new Set(["name", "note", "email"])), [
    { field: "name", mode: "ask", prefillKey: "n", step: 2 },
    { field: "ref", mode: "hide", prefillKey: "r" },
    { field: "note", mode: "ask" },
    { field: "email", mode: "ask" },
  ]);
  assert.equal(sameAsks(before, new Set(["phone", "name"])), true);
  assert.equal(sameAsks(before, new Set(["name"])), false);
});

test("a link that is only a path gets the Space address, and none at all when there is no address", () => {
  const got = { url: "/f/abc", embed: "<iframe src=\"/f/abc\" title=\"A\"></iframe>" };
  assert.deepEqual(wholeLink(got, "https://harbor.example"), { link: "https://harbor.example/f/abc", embed: "<iframe src=\"https://harbor.example/f/abc\" title=\"A\"></iframe>" });
  assert.equal(wholeLink(got, ""), null);
  const full = { url: "https://x.example/f/abc", embed: "e" };
  assert.deepEqual(wholeLink(full, ""), { link: full.url, embed: "e" });
});

test("the held answer is read from the answer, and nothing else counts as held", () => {
  assert.equal(heldTask({ status: "held", taskId: "tsk_1" }), "tsk_1");
  assert.equal(heldTask({ ok: true }), null);
  assert.equal(heldTask(undefined), null);
});

test("search looks at the name and the record type", () => {
  const rows = [{ name: "Intake", type: "Client" }, { name: "Feedback", type: "Matter" }];
  assert.deepEqual(matching(rows, " int ").map((r) => r.name), ["Intake"]);
  assert.deepEqual(matching(rows, "matter").map((r) => r.name), ["Feedback"]);
  assert.equal(matching(rows, "").length, 2);
});
