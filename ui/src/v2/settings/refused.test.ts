// A settings line keeps the server's next step, and a cut off or refused thing is never told twice.
import test from "node:test";
import assert from "node:assert/strict";
import { refused, taken } from "./refused.ts";
import { DataError } from "../provider/types.ts";

test("a refusal by role says what the person can do now", () => {
  const e = new DataError("No.", "permission.role_lacks_permission", "t1", { next: [{ kind: "ask_access", label: "Ask for access" }] });
  assert.equal(refused("That was not changed.", { code: e.code, cause: e.cause }), "That was not changed. Your role does not allow that. Ask an admin for access.");
});

test("something that is not there is not answered with asking for access", () => {
  const e = new DataError("No.", "permission.not_found", "t1", { next: [{ kind: "ask_access", label: "Ask for access" }] });
  assert.equal(refused("That was not changed.", { code: e.code, cause: e.cause }), "That was not changed. Your role does not allow that.");
});

test("a taken name says to pick another", () => {
  const e = { code: "validation.duplicate" };
  assert.equal(taken("Not made. a group with that name exists", e), "Not made. a group with that name exists. Pick another name.");
  assert.equal(taken("Not made. You are offline.", new Error("x")), "Not made. You are offline.");
});

test("an admin is named only when the role or access is the reason", () => {
  const next = [{ kind: "ask_access", label: "Ask for access" }];
  for (const code of ["permission.no_grant", "permission.above_clearance"]) assert.match(refused("No.", { code, next }), /Ask an admin for access\./, code);
  for (const code of ["permission.needs_team", "permission.needs_approval", "permission.limit_reached", "permission.plan_mode"]) assert.doesNotMatch(refused("No.", { code, next }), /admin/, code);
});
