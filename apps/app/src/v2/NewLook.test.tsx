// Who is told that Vyre has a new look.
import test from "node:test";
import assert from "node:assert/strict";
import { newLookThisLoad, settleNewLook, upgradedHere } from "./NewLook.tsx";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test("a device that used 1.0 is told once", () => {
  const s = store();
  assert.equal(upgradedHere("chat", s), true);
  assert.equal(upgradedHere("chat", s), false);
});

test("a new company is never told, also after it visits an old page", () => {
  const s = store();
  assert.equal(upgradedHere(null, s), false);
  assert.equal(upgradedHere("console", s), false);
});

test("the answer holds for the whole page load, also when the screens are built a second time", () => {
  const s = store();
  assert.equal(newLookThisLoad("chat", s), true);
  assert.equal(newLookThisLoad("chat", s), true);
});

test("a browser with nothing from before is never told, whatever is written while the company is set up", () => {
  const s = store();
  settleNewLook(null, s);
  assert.equal(upgradedHere("chat", s), false);
});

test("a browser that used 1.0 is still told after the app has loaded", () => {
  const s = store();
  settleNewLook("chat", s);
  assert.equal(upgradedHere("chat", s), true);
});
