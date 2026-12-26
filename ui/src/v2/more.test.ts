// "More": what a window offers, and that a person is shown only what they can use.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasMore, jobsFor, moreHtml, newPlace } from "./more.ts";
import type { Older } from "./older.ts";

const mail = { kind: "mail", surface: "mail" };

test("a project window asks about its project, a chat window about its chat", () => {
  assert.equal(jobsFor({ kind: "room7", surface: "room", id: "g1", projectId: "p9" })[0]?.id, "project:p9");
  assert.deepEqual(jobsFor({ kind: "room7", surface: "room", id: "c:t4" }), [], "the chat's own menu does them");
  assert.deepEqual(jobsFor({ kind: "room7", surface: "room", id: "g1" }), [], "no project, nothing to open");
});

test("a line this person may not use is left out, and one that needs a computer is said once", () => {
  const older: Older = (id) => (id === "dial" ? null : id === "calendar" || id === "mail-new" ? "computer" : () => {});
  const html = moreHtml({ ...mail, id: "c1" }, older, 0, 0);
  assert.match(html, />Read the whole thread</);
  assert.doesNotMatch(html, /Call a number|Open the calendar|Write a new mail/);
  assert.equal(html.match(/on a computer/g)?.length, 1);
});

test("no button where there is nothing: sample data, a window with no jobs, or nothing this person may open", () => {
  assert.equal(hasMore(mail, undefined), false);
  assert.equal(hasMore({ kind: "forum", surface: "forum" }, () => () => {}), false);
  assert.equal(hasMore(mail, () => null), false);
  assert.equal(hasMore(mail, () => "computer"), true);
});

test("your tasks open in 2.0 for everybody, also where no old page opens; sample data has no such line", () => {
  const project = { kind: "room7", surface: "room", id: "g1", projectId: "p9" };
  assert.match(moreHtml(project, () => null, 0, 0), /data-k="go:tasks"[^>]*>See your tasks</);
  assert.equal(newPlace("go:tasks"), "tasks");
  assert.equal(newPlace("mail-new"), null);
  assert.equal(hasMore(project, undefined), false);
});
