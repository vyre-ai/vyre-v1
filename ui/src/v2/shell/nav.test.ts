// Back and forward rules (L53), on the plain model.
import assert from "node:assert/strict";
import test from "node:test";
import { newNav, note, recent, step, wouldChange } from "./nav.ts";
import type { Entry, Vis } from "./nav.ts";

const wall: Entry = { wall: true, title: "All projects" };
const win = (key: string): Entry => ({ wall: false, key, title: key, target: { kind: "project", id: key } });
const vis = (w: boolean, keys: string[], focus: string | null): Vis => ({ wall: w, keys, focus });

test("the first thing looked at is the first entry; the same thing again adds nothing", () => {
  const n = newNav();
  assert.equal(note(n, wall, null), true);
  assert.equal(note(n, wall, vis(true, [], null)), false);
  assert.equal(n.list.length, 1);
});

test("a window coming onto the screen adds an entry; moving between two windows both on screen adds none", () => {
  const n = newNav();
  note(n, wall, null);
  note(n, win("a"), vis(true, [], null));
  note(n, win("b"), vis(false, ["a"], "a"));
  assert.equal(n.list.length, 3);
  assert.equal(note(n, win("a"), vis(false, ["a", "b"], "b")), false, "a is already on screen beside b");
  assert.equal(n.list.length, 3);
});

test("closing one of two windows adds nothing: the other was on screen already", () => {
  const n = newNav();
  note(n, win("a"), null);
  note(n, win("b"), vis(false, ["a"], "a"));
  assert.equal(note(n, win("a"), vis(false, ["a", "b"], "b")), false);
  assert.equal(n.list.length, 2);
});

test("closing the last window leaves the wall: that is an entry", () => {
  const n = newNav();
  note(n, win("a"), null);
  assert.equal(note(n, wall, vis(false, ["a"], "a")), true);
  assert.equal(n.list.length, 2);
});

test("back and forward walk the list and a new look cuts off the forward side", () => {
  const n = newNav();
  note(n, wall, null);
  note(n, win("a"), vis(true, [], null));
  note(n, win("b"), vis(false, ["a"], "a"));
  const v = vis(false, ["a", "b"], "b");
  assert.equal(step(n, -1, v), 1);
  n.i = 1;
  assert.equal(step(n, 1, vis(false, ["a", "b"], "a")), 2);
  note(n, win("c"), vis(false, ["a"], "a"));
  assert.deepEqual(n.list.map((e) => e.key ?? "wall"), ["wall", "a", "c"]);
  assert.equal(step(n, 1, v), null, "nowhere forward");
});

test("an entry that would change nothing is stepped over", () => {
  const n = newNav();
  note(n, wall, null);
  note(n, win("a"), vis(true, [], null));
  note(n, win("b"), vis(false, ["a"], "a"));
  n.i = 2;
  /* a and b are both open and b is in front; back would bring a to the front: that is a change */
  assert.equal(step(n, -1, vis(false, ["a", "b"], "b")), 1);
  /* with a in front already, the entry for a changes nothing, so back goes on to the wall */
  assert.equal(step(n, -1, vis(false, ["a", "b"], "a")), 0);
  assert.equal(wouldChange(wall, vis(true, ["a"], null)), false);
  assert.equal(wouldChange(win("a"), vis(true, ["a"], "a")), true, "the wall is over a: going to a puts the wall away");
});

test("the list keeps sixty and the last eight places are listed newest first", () => {
  const n = newNav();
  let was: Vis | null = null;
  for (let i = 0; i < 70; i++) {
    note(n, win("w" + i), was);
    was = vis(false, ["w" + i], "w" + i);
  }
  assert.equal(n.list.length, 60);
  assert.equal(n.i, 59);
  const r = recent(n);
  assert.equal(r.length, 8);
  assert.equal(r[0]?.entry.key, "w69");
});
