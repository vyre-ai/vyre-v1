// What an edit of a draft teaches: how the person writes, never what the mail said.
import test from "node:test";
import assert from "node:assert/strict";
import { styleLesson } from "../style.ts";

const LONG = "Hello Dana,\n\nI hope this finds you well. I wanted to let you know that the invoice for March, which is for 4,200 euros, is now ready, and I would be very glad if you could have a look at it when you get a moment.\n\nBest regards,\nAlex";

test("greeting, sign-off and a cut stock phrase are learned, two at most", () => {
  assert.equal(styleLesson(LONG, LONG.replace("Hello", "Hi").replace("Best regards", "Cheers")), 'Open a message with "Hi". Sign off with "Cheers".');
  assert.equal(styleLesson(LONG, LONG.replace("I hope this finds you well. ", "")), 'Do not write "I hope this finds you well".');
});

test("a much shorter version teaches to write shorter", () => {
  assert.equal(styleLesson(LONG, "Hello Dana,\nThe March invoice is ready, please look.\nBest regards,\nAlex"), 'Do not write "I hope this finds you well". Write shorter: say it in about half the words.');
});

test("a changed name, amount or secret teaches nothing, and no word of the mail is ever in a lesson", () => {
  assert.equal(styleLesson(LONG, LONG.replace("4,200", "4,900").replace("Dana", "Sam")), null);
  const said = styleLesson("Hi,\nold", "Dear Mr Okafor,\nThe password is hunter2 and you owe 900.\nKind regards") ?? "";
  for (const word of ["Okafor", "hunter2", "900", "password"]) assert.ok(!said.includes(word), said);
});

test("each stock phrase that was cut is its own phrase, with a straight or a curly apostrophe", () => {
  for (const p of ["I hope you\u2019re well", "just checking in", "just following up", "please don\x27t hesitate"]) {
    assert.match(styleLesson(`${p}. The report is ready for you to read.`, "The report is ready for you to read.") ?? "", /Do not write/, p);
  }
});
