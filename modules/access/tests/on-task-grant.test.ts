// Somebody a person puts on the task of a private agent holds a grant marked "on-task". The mark must reach the live access check: without it the grant would also open the agent's runs, let a guest in, and
// never be found again when they are taken off the task.
import test from "node:test";
import assert from "node:assert/strict";
import { ON_TASK } from "../../../lib/trust.ts";
import { kernelGrant } from "../projections.ts";
import type { GrantRec } from "../projections.ts";

const grant = (source?: string): GrantRec => ({
  id: "gnt_1",
  subject: { kind: "person", id: "usr_cal" },
  resource: { type: "task", id: "tsk_1" },
  level: "use",
  conditions: {},
  by: "usr_bea",
  createdAt: 1,
  ...(source === undefined ? {} : { source }),
});

test("a grant for somebody on a task keeps its mark in the access check, and an ordinary one has none", () => {
  assert.equal(kernelGrant(grant(ON_TASK)).source, ON_TASK);
  assert.equal(kernelGrant(grant()).source, undefined);
});

test("the grant an Automation posts with keeps its mark on a channel, so the check can hold it to posting", () => {
  const on = (type: string): GrantRec => ({ ...grant("automation:aut_1"), subject: { kind: "service", id: "svc_1" }, resource: { type, id: "x_1" } });
  assert.equal(kernelGrant(on("channel")).source, "automation:aut_1");
  assert.equal(kernelGrant(on("mailbox")).source, undefined);
});
