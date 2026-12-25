import test from "node:test";
import assert from "node:assert/strict";
import { before, first, keep, next, resume, skip } from "./path.ts";
import type { World } from "./path.ts";
import type { Facts, How, StepKey } from "./types.ts";

const all: World = { has: () => true, needsLicense: true, claimed: false };
const f = (how: How, more: Partial<Facts> = {}): Facts => ({ how, name: "Maya", ...more });
const brought = { apps: ["Codex"] };
const walk = (how: How, w: World, more: Partial<Facts> = brought): string[] => {
  const seen: string[] = [];
  for (let at: StepKey | "home" = first(f(how, more), w); ; at = next(at, f(how, more), w)) {
    seen.push(at);
    if (at === "home") return seen;
  }
};

test("each way in has its own steps", () => {
  assert.deepEqual(walk("new", all), ["door", "you", "key", "license", "face", "ai", "chats", "knows", "home"]);
  assert.deepEqual(walk("invited", all), ["door", "you", "key", "face", "ai", "chats", "knows", "home"]);
  assert.deepEqual(walk("have", all), ["door", "you", "face", "ai", "home"]);
});

test("a step that is not there, or has nothing to ask, is passed over", () => {
  assert.equal(next("key", f("new"), { ...all, needsLicense: false }), "face");
  assert.equal(next("face", f("new"), { ...all, has: (k) => k !== "ai" }), "chats");
  assert.deepEqual(walk("new", { ...all, has: () => false }), ["home"]);
  const settled = f("have", { agent: { id: "agt_1", name: "Sage", face: "f.dome.sky.cap" }, awake: true });
  assert.equal(next("you", settled, all), "home");
});

test("without a chat and without a word about their work there is nothing to understand", () => {
  assert.equal(walk("new", all, {}).includes("knows"), false);
  assert.equal(next("chats", f("new", { apps: [], about: "  " }), all), "home");
  assert.equal(next("chats", f("new", { apps: [], about: "I roof houses" }), all), "knows");
  assert.equal(next("chats", f("new", brought), all), "knows");
});

test("later on the AI or the chats goes home; elsewhere it goes on", () => {
  assert.equal(skip("ai", f("new"), all), "home");
  assert.equal(skip("chats", f("new"), all), "home");
  assert.equal(skip("license", f("new"), all), "face");
});

test("nobody goes back past an account that is made", () => {
  const made = { ...all, claimed: true };
  assert.equal(before("key", f("new"), all), "you");
  assert.equal(before("license", f("new"), made), null);
  assert.equal(before("face", f("new"), made), null); // the license was given: it is not asked for again
  assert.equal(before("face", f("new"), { ...made, needsLicense: false }), null);
  assert.equal(before("face", f("have"), made), null);
  assert.equal(before("ai", f("new"), made), "face");
  assert.equal(before("chats", f("new", { awake: true }), made), "face");
  assert.equal(before("door", f("new"), all), null);
});

test("what is kept holds no photo and nothing secret, even when a step put it there", () => {
  const facts = { ...f("new", { photo: new Blob(["x"]), agent: { id: "a", name: "Sage", face: "f.dome.sky.cap" } }), password: "hunter22", code: "ABCD" } as Facts;
  assert.deepEqual(keep("ai", facts), { at: "ai", facts: { how: "new", name: "Maya", agent: { id: "a", name: "Sage", face: "f.dome.sky.cap" } } });
  assert.equal(keep("key", facts).at, "you");
});

test("what the person said about their work is still there after a restart", () => {
  const back = resume(keep("knows", f("new", { about: "We roof houses.", work: ["Barn roof"], saving: ["I roof houses."] })), { ...all, claimed: true }).facts;
  assert.deepEqual([back.about, back.work, back.saving], ["We roof houses.", ["Barn roof"], ["I roof houses."]]);
});

test("coming back opens the same step, or the nearest one that still fits", () => {
  const made = { ...all, claimed: true };
  const at = (s: string, w: World): string => resume({ at: s, facts: { how: "new", name: "Maya" } }, w).at;
  assert.equal(at("you", all), "you");
  assert.equal(at("ai", made), "ai");
  assert.equal(at("you", made), "license"); // the account was made, then the app closed
  assert.equal(at("ai", all), "door"); // no account here
  assert.equal(at("home", made), "home");
  assert.equal(resume(null, all).at, "door");
  assert.deepEqual(resume({ at: 7, facts: { how: "x", name: {}, agent: "no", apps: [1, "code"] } }, all).facts, { how: "new", name: "", apps: ["code"] });
});
