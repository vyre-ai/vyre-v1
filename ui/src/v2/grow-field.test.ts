// A writing box that is drawn while nobody can see it (its window is minimised) must not keep a height of nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { growField } from "./grow-field.ts";

const field = (scrollHeight: number) => ({ style: { height: "" }, scrollHeight, ownerDocument: { defaultView: { innerHeight: 900 } } }) as unknown as HTMLTextAreaElement;

test("a box with words grows to them", () => {
  const f = field(64);
  growField(f);
  assert.equal(f.style.height, "64px");
});

test("a box that is not on the screen keeps its own height", () => {
  const f = field(0);
  growField(f);
  assert.equal(f.style.height, "auto");
});
