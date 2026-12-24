// Reloading halfway through joining keeps what was typed. The password, its second copy and the recovery code are never kept.
import assert from "node:assert/strict";
import test from "node:test";
import { initialState, type FlowState, type JoinInvite } from "../../join/logic.ts";
import { forgetDraft, joinDraft, keepDraft } from "./join-draft.ts";

const kept = new Map<string, string>();
(globalThis as { sessionStorage?: unknown }).sessionStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
const invite: JoinInvite = { space: "Acme", host: "acme", by: "Mai", role: "Member", sso: [], github: false, adminKey: false };
const at = (over: Partial<FlowState>): FlowState => initialState(invite, over);
const typed = { stage: "steps" as const, step: 2 as const, first: "Ben", last: "Carter", user: "ben", pw: "correct horse battery", pw2: "correct horse battery", code: "ABCD-EFGH", rec: true as const };

test("after a reload the names are back, and the person is at the password step", () => {
  kept.clear();
  keepDraft("inv1", at(typed));
  const s = initialState(invite, joinDraft("inv1"));
  assert.deepEqual([s.stage, s.step, s.first, s.last, s.user], ["steps", 1, "Ben", "Carter", "ben"]);
  assert.deepEqual([s.pw, s.pw2, s.code, s.rec], ["", "", "", false]);
});

test("no password or recovery code is written anywhere", () => {
  kept.clear();
  keepDraft("inv1", at({ ...typed, siPw: "another secret", siCode: "123456", key: "sk-secret" }));
  const all = [...kept.values()].join(" ");
  for (const secret of ["correct horse", "ABCD-EFGH", "another secret", "123456", "sk-secret"]) assert.ok(!all.includes(secret), secret);
});

test("another invite gets nothing, and finishing forgets it", () => {
  kept.clear();
  keepDraft("inv1", at(typed));
  assert.deepEqual(joinDraft("inv2"), {});
  keepDraft("inv1", at({ ...typed, stage: "done" }));
  assert.deepEqual(joinDraft("inv1"), {});
  keepDraft("inv1", at(typed));
  forgetDraft("inv1");
  assert.deepEqual(joinDraft("inv1"), {});
});

test("before the first step, and with damaged storage, the flow starts as usual", () => {
  kept.clear();
  keepDraft("inv1", at({ stage: "accept" }));
  assert.deepEqual(joinDraft("inv1"), {});
  kept.set("vyre.join.inv1", "{not json");
  assert.deepEqual(joinDraft("inv1"), {});
});
