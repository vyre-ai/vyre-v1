// K5, fail closed: with the audit module deferred, nothing that leaves the Space can begin; with it live, the begun entry is written.
import test from "node:test";
import assert from "node:assert/strict";
import { beginRecorder } from "../src/seams/audit.ts";
import type { AuditRow } from "../src/invoke.ts";

const row = { class: "allow", cap: "mail.send", v: 1, principal: "agt_a", decisionId: "dec_1", reason: "begun", resource: null, traceId: "t", spanId: "s", at: 1, risk: "medium" } as AuditRow;

test("a deferred audit module refuses the begun entry, so the send does not start", () => {
  const written: AuditRow[] = [];
  assert.throws(() => beginRecorder(undefined, (r) => written.push(r))(row), /audit log is not available/);
  assert.throws(() => beginRecorder({ appendRow: () => undefined }, (r) => written.push(r))(row), /audit log is not available/);
  assert.deepEqual(written, []);
});

test("a live audit module writes the begun entry", () => {
  const written: AuditRow[] = [];
  beginRecorder({ appendRow: () => undefined, classOfInvoke: () => "change" }, (r) => written.push(r))(row);
  assert.deepEqual(written, [row]);
});
