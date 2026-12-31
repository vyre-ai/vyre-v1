// "More": what a window offers, and that a person is shown only what they can use.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasMore, jobsFor, moreHtml, newPlace } from "./more.ts";
import type { Older } from "./older.ts";

const mail = { kind: "mail", surface: "mail" };

test("a chat or project window has no More: the chat's own menu is the one menu, and nothing there opens an old page", () => {
  assert.deepEqual(jobsFor({ kind: "room7", surface: "room", id: "g1", projectId: "p9" }), []);
  assert.deepEqual(jobsFor({ kind: "room7", surface: "room", id: "c:t4" }), [], "the chat's own menu does them");
  assert.deepEqual(jobsFor({ kind: "room7", surface: "room", id: "g1" }), [], "no project, nothing to open");
});

test("a line this person may not use is left out, and one that needs a computer is said once", () => {
  const older: Older = (id) => (id === "numbers" ? null : id === "forms" ? "computer" : () => {});
  const html = moreHtml({ kind: "settings", surface: "settings" }, older, 0, 0);
  assert.doesNotMatch(html, /Phone numbers/);
  assert.match(html, />Money spent</);
  assert.match(moreHtml(mail, older, 0, 0), />Write a new mail</, "done by the Mail window itself, no old page asked");
  assert.equal(moreHtml({ kind: "apps", surface: "apps" }, older, 0, 0).match(/on a computer/g)?.length, 1);
});

test("no button where there is nothing: sample data, a window with no jobs, or nothing this person may open", () => {
  assert.equal(hasMore(mail, undefined), false);
  assert.equal(hasMore({ kind: "forum", surface: "forum" }, () => () => {}), false);
  assert.equal(hasMore({ kind: "file", surface: "file", id: "f1" }, () => null), false);
  assert.equal(hasMore(mail, () => "computer"), true);
});

test("only a go: line is a 2.0 window", () => {
  assert.equal(newPlace("go:tasks"), "tasks");
  assert.equal(newPlace("mail-new"), null);
});
