import test from "node:test";
import assert from "node:assert/strict";
import { failureClause, keyHostLine, keyHostLineIn, runFailureClause } from "./failure.ts";

test("a run Vyre refused to go on with is told in the words Vyre refused it with, never as having no words", () => {
  const said = "This AI step has no model. Give it an agent that has a model, or set a model on its agent.";
  assert.equal(runFailureClause("validation.precondition_failed", said), said.slice(0, -1));
  assert.equal(runFailureClause("provider.overloaded", "raw text from a vendor"), failureClause("provider.overloaded"));
});

test("a key that may not go to a site is named with what to do, and only when Vyre itself refused it in exactly those words", () => {
  const line = "#Notely is not allowed to go to agent.notely.example. Allow it on the key's page, or change this step.";
  assert.equal(keyHostLine("#Notely", "agent.notely.example"), line);
  assert.equal(keyHostLineIn("permission.no_grant", line), line);
  assert.equal(keyHostLineIn("permission.no_grant", keyHostLine("This key", "a.example:8443")), keyHostLine("This key", "a.example:8443"));
  // a website, or whoever wrote a Stop step, can put the same sentence into a failure: it must not ask the owner to let a key go there
  for (const code of ["run.stopped", "permission.not_found", "", undefined]) assert.equal(keyHostLineIn(code, line), undefined, String(code));
  for (const message of ["the site said: secret words", `the site said: ${line}`, `${line} secret words`, `${line}\nsecret words`, `${line}\n`, undefined, { line }])
    assert.equal(keyHostLineIn("permission.no_grant", message), undefined, JSON.stringify(message));
});
