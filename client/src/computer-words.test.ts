// The words for the computer a person is on: never "Mac" to someone on Windows, never "this" for a server.
import assert from "node:assert/strict";
import test from "node:test";
import { computerWords, sentenceStart, homeWords } from "./computer-words.ts";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) Firefox/130";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15) Chrome/130 Mobile";

test("each kind of computer gets its own word and file app", () => {
  assert.deepEqual(computerWords({ userAgent: MAC }), { this: "this Mac", your: "your Mac", files: "Finder" });
  assert.deepEqual(computerWords({ userAgent: WIN }), { this: "this PC", your: "your PC", files: "File Explorer" });
  assert.deepEqual(computerWords({ userAgent: LINUX }), { this: "this Linux computer", your: "your Linux computer", files: "your files" });
  assert.deepEqual(computerWords({ userAgent: "something else" }), { this: "this computer", your: "your computer", files: "your files" });
});

test("MacBook is said only when the model says so", () => {
  assert.equal(computerWords({ userAgent: MAC, model: "MacBookPro18,3" }).this, "this MacBook");
  assert.equal(computerWords({ userAgent: MAC, model: "Macmini9,1" }).this, "this Mac");
});

test("the computer's own name wins", () => {
  assert.equal(computerWords({ userAgent: WIN, name: "Studio PC" }).this, "Studio PC");
  assert.equal(computerWords({ userAgent: WIN, name: "  " }).this, "this PC");
});

test("a server is never this computer, whatever the browser is", () => {
  assert.deepEqual(computerWords({ userAgent: MAC, server: true }), { this: "your server", your: "your server", files: "your files" });
});

test("a phone or an iPad is not the computer Vyre is on", () => {
  for (const o of [{ userAgent: PHONE }, { userAgent: ANDROID }, { userAgent: MAC, touchPoints: 5 }])
    assert.deepEqual(computerWords(o), { this: "your computer", your: "your computer", files: "your files" });
});

test("a sentence can start with the words", () => {
  assert.equal(sentenceStart("this Mac"), "This Mac");
});

test("the computer Vyre runs on is this one only when the page comes from this computer", () => {
  const mac = { platform: "MacIntel", userAgent: "Macintosh" };
  for (const host of ["localhost", "127.0.0.1", "[::1]", "tauri.localhost", ""]) assert.equal(homeWords({ ...mac, host }).this, "this Mac", host);
  for (const host of ["vyre.example.com", "100.64.0.3", "studio.local"]) assert.equal(homeWords({ ...mac, host }).this, "the computer Vyre runs on", host);
});
