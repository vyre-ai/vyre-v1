import test from "node:test";
import assert from "node:assert/strict";
import { homeOf, fromAnotherSpace } from "./space-address.ts";

const A = "http://127.0.0.1:4001", B = "http://127.0.0.1:4002";
const spaceIn = (url: string): string | null => new URL(url, "https://tauri.localhost").searchParams.get("space");

test("the address after a switch is the new Space's Home, with nothing of the old one in it", () => {
  const url = homeOf(B);
  assert.equal(new URL(url, "https://tauri.localhost").pathname, "/v2");
  assert.equal(spaceIn(url), B);
});

test("Back into a page of another Space is told apart from a page of this one", () => {
  assert.equal(fromAnotherSpace(`?space=${encodeURIComponent(A)}`, B, false), true);
  assert.equal(fromAnotherSpace(`?space=${encodeURIComponent(B)}`, B, true), false);
});

test("a page that names no Space is another one's only after a switch in this window", () => {
  assert.equal(fromAnotherSpace("", B, false), false);
  assert.equal(fromAnotherSpace("", B, true), true);
});
