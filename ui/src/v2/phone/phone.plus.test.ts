// The plus beside the message box: a press always answers. A chat on a phone takes no files yet, and it says where they can be added.
import test from "node:test";
import assert from "node:assert/strict";
import { makeClick } from "./click.ts";

test("the plus beside the message box says where files can be added", () => {
  const u = { note: "" };
  let drawn = 0;
  const button = { dataset: { a: "plus" } };
  const press = makeClick({ el: { contains: () => true }, u, D: {}, ctx: () => ({}), render: () => void drawn++ } as never);
  press({ target: { closest: () => button } } as never);
  assert.equal(u.note, "A chat on a phone takes no files yet. Add them on a computer.");
  assert.equal(drawn, 1);
});
