// The plus beside the message box: a press always answers. A chat can not take files yet, and it says so in the computer's words.
import test from "node:test";
import assert from "node:assert/strict";
import { makeClick } from "./click.ts";

test("the plus beside the message box says what can be added where", () => {
  const u = { note: "" };
  let drawn = 0;
  const button = { dataset: { a: "plus" } };
  const press = makeClick({ el: { contains: () => true }, u, D: {}, ctx: () => ({}), render: () => void drawn++ } as never);
  press({ target: { closest: () => button } } as never);
  assert.equal(u.note, "Files can be added to Forum posts so far.");
  assert.equal(drawn, 1);
});
