// Typing shows before the server answers (ticket 611): what a person sees while their keys are still on the way, and that nothing is ever guessed where the server does not echo.
import test from "node:test";
import assert from "node:assert/strict";
import { typingAhead } from "./predict.ts";
import { parseLine } from "./TmuxScreen.tsx";

const plain = (l: string): string => parseLine(l).map((s) => s.text).join("");
const screen = (text: string, x: number, y = 0, hidden = false) => ({ text, cols: 40, rows: 3, cursor: { x, y }, hidden });
const rig = () => {
  let t = 1000;
  const ahead = typingAhead(plain, () => t);
  return { ahead, later: (ms: number) => (t += ms), see: (s: ReturnType<typeof screen>) => ahead.show(s) };
};
/** The person types "g" and the server echoes it: from here on their typing is known to show on this line. */
function echoed() {
  const r = rig();
  r.see(screen("$", 2));
  r.ahead.type({ text: "g" });
  r.see(screen("$ g", 3));
  return r;
}

test("after the server has shown one letter, the next ones show at once, with the cursor after them", () => {
  const r = echoed();
  r.ahead.type({ text: "it" });
  const v = r.see(screen("$ g", 3));
  assert.equal(plain(v.text), "$ git");
  assert.deepEqual(v.cursor, { x: 5, y: 0 });
  r.ahead.type({ text: " " });
  r.ahead.type({ text: "s" });
  const w = r.see(screen("$ gi", 4));
  assert.equal(plain(w.text), "$ git s", "what the server has not shown yet stays in front of it");
  assert.equal(plain(r.see(screen("$ git s", 7)).text), "$ git s", "no letter twice once the server has them all");
});

test("the first letter of a line waits for the server", () => {
  const r = rig();
  r.see(screen("$", 2));
  r.ahead.type({ text: "l" });
  assert.equal(r.see(screen("$", 2)).text, "$");
});

test("a password prompt never shows a letter, not even right after a line that did echo", () => {
  const r = echoed();
  r.ahead.type({ key: "Enter" });
  r.see(screen("$ g\nPassword:", 10, 1));
  for (const c of "hunter2") r.ahead.type({ text: c });
  r.later(500);
  assert.equal(r.see(screen("$ g\nPassword:", 10, 1)).text, "$ g\nPassword:");
});

test("a prompt that appears by itself ends the guessing until the server echoes again", () => {
  const r = echoed();
  r.see(screen("$ g\nPassword:", 10, 1));
  r.ahead.type({ text: "s" });
  assert.equal(r.see(screen("$ g\nPassword:", 10, 1)).text, "$ g\nPassword:");
});

test("when the server shows something else, its screen wins", () => {
  const r = echoed();
  r.ahead.type({ text: "it" });
  const v = r.see(screen("$ g\nhello", 0, 2));
  assert.equal(v.text, "$ g\nhello");
});

test("a key that is not plain text, and a paste, show nothing by guess and wait for the server again", () => {
  for (const k of [{ key: "Tab" }, { key: "BSpace" }, { paste: "rm -rf x" }, { text: "é" }] as const) {
    const r = echoed();
    r.ahead.type(k);
    r.ahead.type({ text: "a" });
    assert.equal(r.see(screen("$ g", 3)).text, "$ g", JSON.stringify(k));
  }
});

test("a guess the server does not confirm in three seconds is taken away", () => {
  const r = echoed();
  r.ahead.type({ text: "it" });
  assert.equal(plain(r.see(screen("$ g", 3)).text), "$ git");
  r.later(3100);
  assert.equal(r.see(screen("$ g", 3)).text, "$ g");
});

test("nothing is guessed over text already right of the cursor, past the edge, or on a hidden screen", () => {
  const mid = echoed();
  mid.see(screen("$ g", 3));
  mid.ahead.type({ text: "x" });
  assert.equal(mid.see(screen("$ g", 2)).text, "$ g", "the cursor moved back into the line");
  const hidden = echoed();
  hidden.ahead.type({ text: "it" });
  assert.equal(hidden.see(screen("$ g", 3, 0, true)).text, "$ g");
  const edge = echoed();
  edge.ahead.type({ text: "x".repeat(60) });
  assert.ok(plain(edge.see(screen("$ g", 3)).text).length <= 39);
});
