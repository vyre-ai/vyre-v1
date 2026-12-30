// The next step on an error reaches the sentence a person reads (ticket 736).
import assert from "node:assert/strict";
import { test } from "node:test";
import { pressIn, stepsOf, withStep } from "./next-step.ts";

const err = (...next: [string, string][]) => ({ next: next.map(([kind, label]) => ({ kind, label })) });

test("the step follows the sentence, also when it rides on the cause", () => {
  const e = err(["retry", "Try again"]);
  assert.equal(withStep("That did not finish", e), "That did not finish. Try again.");
  assert.equal(withStep("That was not saved.", { cause: e }), "That was not saved. Try again.");
  assert.deepEqual(stepsOf({ cause: e }).map((s) => s.kind), ["retry"]);
});

test("several steps read as a choice", () => {
  const e = { code: "provider.failed", ...err(["retry", "Try again"], ["switch_model", "Use another model"], ["report", "Report a problem"]) };
  assert.equal(withStep("The AI stopped.", e), "The AI stopped. Try again, use another model, or report a problem.");
});

// each of these read wrong on a real server: a stock step says nothing true about the refusal it is stuck to
test("a stock step that may not fit is not added", () => {
  assert.equal(withStep("built-in roles are locked except to clone.", err(["edit_input", "Change what you sent"])), "built-in roles are locked except to clone.");
  assert.equal(withStep("There is no project called x that you can see.", err(["ask_access", "Ask for access"], ["contact_admin", "Contact an admin"])), "There is no project called x that you can see.");
  const line = { code: "provider.network", ...err(["switch_model", "Use another model"]) };
  assert.equal(withStep("Couldn't reach Vyre.", line), "Couldn't reach Vyre.");
});

test("a step the sentence already names is not said twice, and no step changes nothing", () => {
  assert.equal(withStep("The service is down. Try again later.", err(["retry", "Try again"])), "The service is down. Try again later.");
  assert.equal(withStep("Plain.", new Error("x")), "Plain.");
  assert.equal(withStep("Plain.", { next: [{ kind: 1 }] }), "Plain.");
});

test("a step a press can do is offered as a button, and its words leave the line", () => {
  const out = withStep("It broke.", err(["retry", "Try again"], ["report", "Report a problem"]));
  assert.deepEqual(pressIn(out), { kind: "report", label: "Report a problem", text: "It broke. Try again." });
  assert.equal(pressIn(withStep("It broke.", err(["wait", "Wait a moment"]))), undefined);
  // the finished sentence passed through again stays as it is
  assert.equal(withStep(out, err(["report", "Report a problem"])), out);
});

test("a sentence that already says it keeps its words and gets the button too", () => {
  const said = "Something went wrong. If it keeps happening, report a problem.";
  const out = withStep(said, { next: [{ kind: "report", label: "Report a problem" }] });
  assert.equal(out, said);
  assert.deepEqual(pressIn(out), { kind: "report", label: "Report a problem", text: said });
});

test("a wrong password or code is not answered with settings or a button", () => {
  for (const code of ["auth.invalid_code", "auth.bad_credentials"]) {
    const out = withStep(`That did not work (${code}).`, { code, ...err(["open_settings", "Open settings"], ["reconnect", "Reconnect"]) });
    assert.equal(out, `That did not work (${code}).`);
    assert.equal(pressIn(out), undefined);
  }
});
