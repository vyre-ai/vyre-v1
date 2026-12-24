// Words still on their way are one person's: nobody else who uses this device sees or sends them, and signing out empties them.
import assert from "node:assert/strict";
import test from "node:test";
import { clearStored, writeStored } from "./stored.ts";
import { unsentBox } from "./unsent-box.ts";

const device = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const words = (d: ReturnType<typeof device>): boolean => [...d.m.values()].some((v) => v.includes("Call them"));

test("each person reads their own, per Space, and another person signing in removes it", () => {
  const d = device();
  unsentBox(d, "spc_1", "usr_a")!.setItem("x", "Call them");
  assert.equal(unsentBox(d, "spc_1", "usr_a")!.getItem("x"), "Call them");
  assert.equal(unsentBox(d, "spc_2", "usr_b")!.getItem("x"), null);
  assert.equal(words(d), true);
  assert.equal(unsentBox(d, "spc_1", "usr_b")!.getItem("x"), null);
  assert.equal(words(d), false);
});

test("signing out removes them", () => {
  const d = device();
  writeStored({ baseUrl: "http://s", token: "t", personId: "usr_a", marker: "m", def: { spaceId: "spc_1", name: "A" } as never }, d);
  unsentBox(d, "spc_1", "usr_a")!.setItem("x", "Call them");
  clearStored(d);
  assert.equal(words(d), false);
});

test("a browser with no storage says it cannot keep", () => assert.equal(unsentBox(undefined, "spc_1", "usr_a"), null));
