// What the Share window says about who can see a thing, from the product's own answer.
import test from "node:test";
import assert from "node:assert/strict";
import { readShares, line, outcome } from "./model.ts";

const names = new Map([["usr_me", "Alex Kim"], ["usr_maya", "Maya Chen"], ["agt_1", "Docs"], ["usr_sam", "Sam Lee"]]);
const g = (kind: string, id: string, through: string, level = "view") => ({ grant: { id: `g_${id}_${through}`, subject: { kind, id }, level }, through });
const read = (...shares: unknown[]) => readShares({ shares, can: { share: true } }, "usr_me", names);

test("nothing shared is only you, and your own place as owner is not listed", () => {
  const s = read(g("person", "usr_me", "owner", "manage"));
  assert.equal(s.mode, "only");
  assert.equal(line(s, "Northwind"), "Only you can see it now.");
});

test("people and agents are named", () => {
  const s = read(g("person", "usr_maya", "direct"), g("agent", "agt_1", "direct"));
  assert.equal(s.mode, "people");
  assert.equal(line(s, "Northwind"), "You, Maya Chen and Docs can see it.");
});

test("a long list is counted, not spelled out", () => {
  const s = read(g("person", "usr_maya", "direct"), g("agent", "agt_1", "direct"), g("person", "usr_sam", "direct"), g("person", "usr_x", "direct"));
  assert.equal(line(s, "Northwind"), "You, Maya Chen, Docs and 2 others can see it.");
});

test("everyone beats the names", () => {
  const s = read(g("person", "usr_maya", "direct"), g("group", "grp_everyone", "direct"));
  assert.equal(s.mode, "everyone");
  assert.equal(line(s, "Northwind"), "Everyone in Northwind can see it.");
});

test("someone who gets in through the folder cannot be taken out here", () => {
  const s = read(g("person", "usr_maya", "folder"));
  assert.equal(s.mode, "only");
  assert.deepEqual(s.direct, []);
  assert.equal(line(s, "Northwind"), "You and Maya Chen can see it.");
  assert.equal(s.fromFolder, true);
});

test("when the thing is not yours, the owner is named", () => {
  const s = readShares({ shares: [g("person", "usr_maya", "owner", "manage")], can: { share: false } }, "usr_me", names);
  assert.equal(s.canShare, false);
  assert.equal(line(s, "Northwind"), "You and Maya Chen can see it.");
});

test("a folder that only lets in you and your own assistant is not something to change there", () => {
  const s = readShares({ shares: [g("person", "usr_me", "folder"), g("agent", "agt_mine", "folder")] }, "usr_me", names, new Set(["agt_mine"]));
  assert.equal(s.fromFolder, false);
});

test("when others still see it through something else, neither line says only you", () => {
  const s = read(g("agent", "agt_1", "folder"));
  assert.equal(s.mode, "only");
  assert.equal(outcome(s, "Plans", "Northwind"), "You and Docs can see Plans.");
  assert.equal(outcome(read(), "Plans", "Northwind"), "Only you can see Plans now.");
});

test("something another person owns is never ticked as only yours", () => {
  const s = readShares({ shares: [g("person", "usr_maya", "owner", "manage"), g("person", "usr_me", "direct", "view")], can: { share: false } }, "usr_me", names);
  assert.equal(s.mode, "people");
});
