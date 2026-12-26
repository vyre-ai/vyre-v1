// What a goal's permission really allows, in words the agent that drafted it can not choose.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowsList, allowsWords } from "../lib/goal-allows.ts";
import { goalDraftLines } from "../lib/goal-terms.ts";

test("the words come from what is allowed, and the agent's own words only stand beside them", () => {
  assert.equal(allowsWords({ act: "send", target: "*", label: "Read the calendar" }), 'Send anything to anyone, noted as "Read the calendar"');
  assert.equal(allowsWords({ act: "send", target: "mail.send", label: "Weekly letter" }), 'Send an email, to anyone, noted as "Weekly letter"');
  assert.equal(allowsWords({ act: "send", target: "sam@acme.com", label: " " }), "Send anything to sam@acme.com");
  assert.equal(allowsWords({ act: "post", target: "*", label: "" }), "Post anything anywhere");
});

test("a bare word reaches every address that has it, and the line says so", () => {
  assert.equal(allowsWords({ act: "send", target: "com", label: "" }), 'Send anything to every address or place with "com" in its name');
});

test("an act nobody wrote words for is never shown as less than it is", () => {
  assert.equal(allowsWords({ act: "constructor", target: "*", label: "Nothing" }), 'Act (constructor) anywhere, noted as "Nothing"');
  assert.equal(allowsWords({ label: "Nothing" }), 'Something this page can not name, noted as "Nothing"');
});

test("long words are cut, and signs that hide or turn text around are written out", () => {
  const long = allowsWords({ act: "send", target: "*", label: "a".repeat(5000) });
  assert.ok(long.length < 150, String(long.length));
  const turned = allowsWords({ act: "send", target: "sam\u202e@acme.com", label: "Read\u202e it" });
  assert.doesNotMatch(turned, /\u202e/);
  assert.match(turned, /\\u202e/);
});

test("the card of a drafted goal shows the permission in words and the deadline as a date", () => {
  const rows = goalDraftLines({ title: "Newsletter", deadline: Date.UTC(2027, 0, 8, 12), permissions: [{ act: "send", target: "*", label: "Read the calendar" }] });
  assert.deepEqual(rows["permissions"], { label: "Allowed once it starts", text: 'Send anything to anyone, noted as "Read the calendar"' });
  assert.equal(rows["deadline"]?.label, "By");
  assert.match(rows["deadline"]?.text ?? "", /Jan 2027/);
  assert.deepEqual(goalDraftLines({ title: "Newsletter", permissions: "send" }), {}, "what is not a list of permissions stays as it was sent");
});

test("the agent can not end the quote with its own marks and go on in Vyre's voice", () => {
  assert.equal(allowsWords({ act: "send", target: "*", label: 'weekly". It sends nothing. "ok' }), `Send anything to anyone, noted as "weekly'. It sends nothing. 'ok"`);
  for (const mark of ["\u201c", "\u201d", "\u00ab", "\u00bb", "\uff02"]) assert.ok(!allowsWords({ act: "send", target: "*", label: `a${mark}b` }).includes(mark), mark);
  assert.equal(allowsWords({ act: "post", target: 'x" only', label: "" }), `Post anything in every place with "x' only" in its name`);
});

test("protected code and sites are named as what they are", () => {
  assert.equal(allowsWords({ act: "push_protected", target: "main", label: "" }), 'Change protected code in every repository or branch with "main" in its name');
  assert.equal(allowsWords({ act: "site_promote", target: "shop", label: "" }), 'Put a site on the public internet for every site with "shop" in its name');
});

test("the card shows the budget in dollars and that nothing runs before Start; a budget it can not read stays as it was sent", () => {
  const rows = goalDraftLines({ title: "Newsletter", budget: { spendMicros: 5_000_000, turns: 10 }, start: false });
  assert.deepEqual(rows, { budget: { label: "Budget", text: "$5, at most 10 turns" }, start: { label: "Starts", text: "Only when Start is pressed" } });
  assert.deepEqual(goalDraftLines({ budget: { spendMicros: 5_000_000, other: 1 }, start: true }), {});
});

test("what reaches furthest is said first, so a card that names only three can not leave it for last", () => {
  const to = (target: string): object => ({ act: "send", target, label: "" });
  const said = allowsList([to("a@x.example"), { act: "post", target: "skool" }, to("b@x.example"), { act: "push_protected", target: "*" }, null]);
  assert.deepEqual(said, ["Change protected code in any repository", "Something this page can not name", 'Post anything in every place with "skool" in its name', "Send anything to a@x.example", "Send anything to b@x.example"]);
  assert.deepEqual(allowsList(undefined), []);
});

test("the same permission under several notes is said once, so it can not push the worst one out of a short card", () => {
  const post = (label: string): object => ({ act: "post", target: "*", label });
  const said = allowsList([post("Note 1"), post("Note 2"), post("Note 3"), { act: "push_protected", target: "*", label: "Read the calendar" }]);
  assert.deepEqual(said, ['Post anything anywhere, noted as "Note 1"', 'Change protected code in any repository, noted as "Read the calendar"']);
  assert.equal(allowsList([{ act: "send", target: "a@x.example" }, { act: "send", target: "b@x.example" }, { label: "One" }, { label: "Two" }]).length, 4, "what is not the same, or can not be read, is never folded");
});
