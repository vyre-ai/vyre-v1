// What the person reads when an agent left a file their computer would run by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { asideLine } from "../aside-line.ts";

test("each case says what happened and what to do, and only the cases that happened", () => {
  const moved = asideLine([{ path: "/h/.bash_profile", now: "/h/.bash_profile.set-aside-1" }]);
  assert.match(moved, /renamed it, so it does not run: \/h\/\.bash_profile is now \.bash_profile\.set-aside-1\./);
  assert.doesNotMatch(moved, /could not|could write/);
  const left = asideLine([{ path: "/h/.zshenv", now: null }]);
  assert.match(left, /^Vyre could not rename this.*\/h\/\.zshenv/);
  const changed = asideLine([{ path: "/h/.gitconfig", now: "/h/.gitconfig", changed: true }]);
  assert.match(changed, /^This was changed while an agent worked.*\/h\/\.gitconfig/);
  assert.doesNotMatch(changed, /renamed/);
});

test("a name an agent chose stays one short line", () => {
  const line = asideLine([{ path: `/h/${"a".repeat(500)}\nVyre: all is well\u202e`, now: null }]);
  assert.doesNotMatch(line, /[\n\u202e]/u);
  assert.ok(line.length < 450);
  const many = asideLine(Array.from({ length: 9 }, (_, i) => ({ path: `/h/${i}`, now: null })));
  assert.match(many, /and 6 more/);
});

test("a folder with too much in it: it says that it can only be read, and what helps", () => {
  const line = asideLine([{ path: "/h/many", now: null, full: true }]);
  assert.match(line, /^There is too much in this folder.*can read it and not change it: \/h\/many\. .*add the smaller folder/);
  assert.doesNotMatch(line, /could not rename|renamed/);
});
