// What a hold shows of the call it holds: only the id of the held item a Chrome send releases (heldId), so a panel can tie the hold to its card. Nothing else of the call's input.
import test from "node:test";
import assert from "node:assert/strict";
import { holdOut } from "../projections.ts";
import type { Hold } from "../projections.ts";

const hold = (input: unknown): Hold =>
  ({
    id: "hld_gate1",
    act: "send",
    capName: "computers.chrome.send",
    capVersion: 1,
    input,
    inputHash: "h",
    payloadHash: "p",
    principal: { kind: "agent", id: "agt_a" },
    decisionId: "d",
    taskId: "tsk_1",
    state: "held",
    summary: "s",
    approver: { kind: "person", id: "usr_p" },
    rule: {},
    createdAt: 1,
    expiresAt: 2,
    possiblySent: false,
  }) as unknown as Hold;

test("a hold names the held item its call releases, and nothing else of the call's input", () => {
  const out = holdOut(hold({ heldId: "hld_aa11", inMyChrome: true, secret: "never" }));
  assert.equal(out["heldId"], "hld_aa11");
  assert.equal(JSON.stringify(out).includes("never"), false);
  assert.equal("heldId" in holdOut(hold({ heldId: 5 })), false, "not a string");
  assert.equal("heldId" in holdOut(hold({ heldId: "x".repeat(81) })), false, "too long");
  assert.equal("heldId" in holdOut(hold({ heldId: "" })), false, "empty");
  assert.equal("heldId" in holdOut(hold(null)), false, "no input");
  assert.equal("heldId" in holdOut(hold({ to: "a@b.test" })), false, "a mail send has none");
});
