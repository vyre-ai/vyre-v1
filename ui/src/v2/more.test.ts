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
  const older: Older = (id) => (id === "dial" ? null : id === "mail-new" ? "computer" : () => {});
  const html = moreHtml({ ...mail, id: "c1" }, older, 0, 0);
  assert.doesNotMatch(html, /Read the whole thread/, "Mail shows the whole thread itself");
  assert.doesNotMatch(html, /Call a number|Write a new mail/);
  assert.match(html, />Open the calendar</, "a page of 2.0, for everybody");
  assert.equal(html.match(/on a computer/g)?.length, 1);
});

test("no button where there is nothing: sample data, a window with no jobs, or nothing this person may open", () => {
  assert.equal(hasMore(mail, undefined), false);
  assert.equal(hasMore({ kind: "forum", surface: "forum" }, () => () => {}), false);
  assert.equal(hasMore({ kind: "vault", surface: "vault" }, () => null), false);
  assert.equal(hasMore(mail, () => "computer"), true);
});

test("only a go: line is a 2.0 window", () => {
  assert.equal(newPlace("go:tasks"), "tasks");
  assert.equal(newPlace("mail-new"), null);
});
