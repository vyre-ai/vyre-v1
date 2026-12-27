// The plus beside the message box: a press asks for files.
import test from "node:test";
import assert from "node:assert/strict";
import { makeClick } from "./click.ts";

test("the plus beside the message box asks for files", () => {
  let asked = 0;
  const button = { dataset: { a: "plus" } };
  const press = makeClick({ el: { contains: () => true }, u: {}, D: {}, ctx: () => ({}), render: () => undefined, files: { pick: async () => void asked++ } } as never);
  press({ target: { closest: () => button } } as never);
  assert.equal(asked, 1);
});
