// Who is tried again when the host may not share a project's folder or channel: the person who pressed, never an agent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rolePerson, saidYes, seatRule, takesOver, triesAsPerson } from "./project-chat-people.ts";

const refused = { cap: "projects.members.set", name: "access.share", person: "usr_ada", code: "permission.no_grant" };

test("a person whose project the host may not share is tried again with their own right", () => {
  assert.equal(triesAsPerson(refused), true);
  assert.equal(triesAsPerson({ ...refused, code: "permission.not_contained" }), true);
  assert.equal(triesAsPerson({ ...refused, code: "validation.not_found" }), true, "a page only its owner can open");
});

test("an agent nobody said yes to is never tried again, whatever the refusal", () => {
  const person = rolePerson({ principal: { kind: "agent", id: "agt_a" } });
  assert.equal(person, undefined);
  for (const code of ["permission.no_grant", "validation.not_found", "permission.not_contained"]) assert.equal(triesAsPerson({ ...refused, person, code }), false, code);
});

test("the person is the one who pressed, or who said yes on the card, and nobody else", () => {
  assert.equal(rolePerson({ principal: { kind: "person", id: "usr_ada" } }), "usr_ada");
  assert.equal(rolePerson({ principal: { kind: "person", id: "usr_ada" }, approvedBy: "usr_bo" }), "usr_ada");
  const card = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_bo", approvedBy: "usr_bo", callerCap: "gate.release" };
  assert.equal(rolePerson(card), "usr_bo");
  assert.equal(rolePerson({ ...card, approvedBy: "agt_b" }), undefined);
  assert.equal(rolePerson({ ...card, approvedBy: "usr_ada" }), undefined, "somebody it does not work for");
  assert.equal(rolePerson({ ...card, callerCap: "projects.create" }), undefined, "a yes for something bigger");
});

test("nothing but giving or ending a role is tried again, and only after a refusal of access", () => {
  assert.equal(triesAsPerson({ ...refused, name: "access.unshare" }), true, "the right an agent holds as the maker");
  for (const cap of ["projects.members.remove", "projects.teammates.remove"]) {
    assert.equal(triesAsPerson({ ...refused, cap, name: "access.unshare" }), true, cap);
    assert.equal(triesAsPerson({ ...refused, cap }), false, `${cap} gives nothing`);
  }
  assert.equal(triesAsPerson({ ...refused, cap: "projects.create" }), false);
  assert.equal(triesAsPerson({ ...refused, cap: "projects.create", name: "access.unshare" }), false);
  assert.equal(triesAsPerson({ ...refused, name: "channels.agents.add" }), false);
  assert.equal(triesAsPerson({ ...refused, code: "validation.bad_input" }), false);
  assert.equal(triesAsPerson({ ...refused, code: undefined }), false);
});

test("Allow counts as the person's own press only for the one the agent works for, on the card's own request", () => {
  const asked = { principal: { kind: "agent" }, actingFor: "usr_anna", approvedBy: "usr_anna", callerCap: "gate.release" };
  assert.equal(saidYes(asked), "usr_anna");
  assert.equal(saidYes({ ...asked, approvedBy: undefined }), null, "nobody pressed");
  assert.equal(saidYes({ ...asked, approvedBy: "usr_olivia" }), null, "somebody else's yes gives nothing of Anna's");
  assert.equal(saidYes({ ...asked, callerCap: "projects.create" }), null, "a yes for something else");
  assert.equal(saidYes({ ...asked, callerCap: undefined }), null);
  assert.equal(saidYes({ ...asked, actingFor: undefined, approvedBy: undefined }), null, "an agent that works for nobody");
  assert.equal(saidYes({ ...asked, principal: { kind: "service" } }), null);
});

// Who may be given the lead of a project whose closed chat they are not in: only somebody the server itself hands it to, and never for anybody else.
const LEAD = { principal: "usr_lea", role: "lead" };
const lea = { origin: "seam", depth: 0, principal: { kind: "person", id: "usr_lea" } };

test("only the server's own first call, for the person who takes it, as the lead", () => {
  assert.equal(takesOver(lea, LEAD), true);
  for (const origin of ["user", "mcp", "session", "hook", "gate", "module"]) assert.equal(takesOver({ ...lea, origin }, LEAD), false, origin);
  assert.equal(takesOver({ ...lea, depth: 1 }, LEAD), false, "a call made inside another");
  assert.equal(takesOver({ ...lea, principal: { kind: "agent", id: "usr_lea" } }, LEAD), false, "an agent");
  assert.equal(takesOver(lea, { ...LEAD, principal: "usr_ada" }), false, "somebody else");
  assert.equal(takesOver(lea, { ...LEAD, role: "member" }), false, "an invite");
  assert.equal(takesOver(lea, null), false);
});

test("it goes through without a seat in the chat, and everybody else from outside is refused", async () => {
  const rule = (takes: boolean) => seatRule({ ask: async () => "no", byPerson: true, takesOver: takes, traceId: "t" });
  const taken = rule(true);
  await taken.check();
  assert.equal(taken.way("channels.members.add"), "skip");
  assert.equal(taken.way("access.share"), "program");
  await assert.rejects(rule(false).check(), (e: { error?: { code?: string } }) => e.error?.code === "permission.no_grant");
});
