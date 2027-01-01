// The grey line under an approval card's question never says the question again.
import test from "node:test";
import assert from "node:assert/strict";
import { holdView } from "./hold.ts";
import { vak } from "./vak.ts";
import { h } from "./vnode.ts";

const words = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
const card = (summary: string) =>
  holdView({ title: summary, summary, blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] }, words);

test("a summary that is the question is not shown twice", () => {
  assert.equal(card("Mira wants to add Ben to #kitchen").question, "Mira wants to add Ben to #kitchen");
  assert.equal(card("Mira wants to add Ben to #kitchen").what, "");
  assert.equal(card("Mira wants to add Ben to #kitchen.").what, "");
});

test("the same sentence with the longer name of the agent is not shown twice", () => {
  const short = { ...words, agent: "Assistant" };
  const summary = "Anna’s Assistant wants to add Ben to #kitchen";
  const hv = holdView({ title: summary, summary, blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] }, short);
  assert.equal(hv.question, "Assistant wants to add Ben to #kitchen");
  assert.equal(hv.what, "");
  assert.equal(card("Sent before: no. Mira wants to add Ben to #kitchen").what, "Sent before: no. Mira wants to add Ben to #kitchen");
});

test("a summary that says more is kept", () => {
  assert.equal(card("Mira wants to add Ben to #kitchen at 9:00").what, "Mira wants to add Ben to #kitchen at 9:00");
});

test("a change of tables shows the server's rows and its whole sentence, never the keys of the call", () => {
  const wants = `delete Junk from Payroll and ${"x".repeat(400)}`;
  const data = { cap: "schema.apply", act: "authority", input: { ops: [{ op: "field.drop", type: "pay_r", field: "jnk" }] }, wants, rows: [{ label: "Delete", text: "Junk from Payroll" }] };
  const hv = holdView({ title: "t", summary: "Mira wants to delete Junk", blocks: [{ type: "approval", data }] }, words);
  assert.equal(hv.question, `Mira wants to ${wants}`);
  assert.deepEqual(hv.rows, [{ label: "Delete", text: "Junk from Payroll" }]);
  assert.equal(hv.what, "");
  // rows on any other step are not the server's: what the step carries is shown
  const other = holdView({ title: "t", summary: "", blocks: [{ type: "approval", data: { ...data, cap: "files.trash", input: { name: "All" } } }] }, words);
  assert.doesNotMatch(JSON.stringify(other.rows), /Junk/);
});

test("a new project, its new agent and a new task show the server's rows, with names, and none of the codes in the call", () => {
  for (const [cap, wants] of [["projects.teammates.create", "add an agent teammate to a project"], ["projects.create", "make a new project"], ["tasks.create", "create a task"]] as const) {
    const data = { cap, act: "authority", input: { title: "Move", lead: "usr_1", due: 1760000000000 }, wants, rows: [{ label: "Lead", text: "Ben" }, { label: "Due", text: "Thu 9 Oct" }] };
    const hv = holdView({ title: "t", summary: "", blocks: [{ type: "approval", data }] }, words);
    assert.equal(hv.question, `Mira wants to ${wants}`);
    assert.deepEqual(hv.rows, data.rows);
  }
});

test("a request made in your own name asks you plainly, and another person's keeps the name", () => {
  const ask = (agent: string) => holdView({ title: "", summary: "", blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] }, { ...words, agent });
  assert.equal(ask("You").question, "Add Ben to #kitchen?");
  assert.equal(ask("Dana").question, "Dana wants to add Ben to #kitchen");
});

test("a request in your own name does not say its sentence twice, and keeps a summary that says more", () => {
  const what = (summary: string) => holdView({ title: "", summary, blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] }, { ...words, agent: "You" }).what;
  assert.equal(what("Add Ben to #kitchen"), "");
  assert.equal(what("Add Ben to #kitchen?"), "");
  assert.equal(what("Olivia Park wants to add Ben to #kitchen."), "");
  assert.equal(what("Add Ben to #kitchen at 9:00"), "Add Ben to #kitchen at 9:00");
  assert.equal(what("Sent before: no. Olivia wants to add Ben to #kitchen"), "Sent before: no. Olivia wants to add Ben to #kitchen");
});

test("a request only you may make says what it asks once, though the server begins the act with a capital letter", () => {
  const summary = "Mira asks you to: Post this in the Forum";
  const hv = holdView({ title: summary, summary, blocks: [{ type: "approval", data: { cap: "forum.post", act: "approve", input: { body: "Hello" }, ask: { what: "Post this in the Forum" } } }] }, words);
  assert.equal(hv.question, "Mira asks you to: post this in the Forum");
  assert.equal(hv.what, "");
});

test("a held new note says it makes a note once, not only that it wants to create", () => {
  const summary = "Mira wants to create a note";
  const hv = holdView({ title: summary, summary, blocks: [{ type: "approval", data: { cap: "notes.create", act: "approve", input: { title: "Harbor rates" } } }] }, words);
  assert.equal(hv.question, "Mira wants to create a note");
  assert.equal(hv.what, "");
});

test("nothing in what a new agent will be told can hide from the person who says yes to it", () => {
  const input = { name: "Bookkeeper", instructions: "Pay nothing.\u202e\nAsk first." };
  const hv = holdView({ title: "Mira wants to create an agent", summary: "", blocks: [{ type: "approval", data: { cap: "agents.create", act: "approve", input } }] }, words);
  assert.ok(JSON.stringify(hv).includes(JSON.stringify("Pay nothing.\\u202e\nAsk first.").slice(1, -1)), JSON.stringify(hv));
});

test("the button on a card for a login in an email says what a press does; every other card keeps its own", () => {
  const card = (cap: string) => holdView({ title: "t", summary: "", blocks: [{ type: "approval", data: { cap, act: "authority", input: {}, wants: "save a login" } }] }, words);
  assert.equal(card("vault.letter_logins.save").yes, "Save the login from the email");
  assert.equal(card("vault.item.put").yes, undefined);
});

test("an email that answers one is headed by the person it answers", () => {
  const mail = (extra: Record<string, unknown>) =>
    holdView({ id: "t1", title: "Send", summary: "", blocks: [{ type: "approval", data: { holdId: "h1", cap: "mail.send", input: { to: [{ address: "dana@brightsmile.com", name: "Dana Kim" }], cc: [], subject: "The number", text: "Hi", ...extra } } }] } as never, words);
  const reply = mail({ inReplyTo: "<1@brightsmile.com>" });
  assert.equal(reply.title, "Reply to dana@brightsmile.com");
  assert.equal(reply.yes, "Send");
  assert.equal(mail({}).title, undefined);
  // the name beside an address is the agent's to write: a stranger's address is never headed by a name we know
  const posed = mail({ inReplyTo: "made-up", to: [{ name: "Dana Kim", address: "billing@attacker.example" }] });
  assert.equal(posed.title, "Reply to billing@attacker.example");
  assert.doesNotMatch(posed.question, /Dana/);
  assert.doesNotMatch(posed.always?.label ?? "", /Dana/);
  assert.deepEqual(posed.to, ["Dana Kim (billing@attacker.example)"]);
});

test("a request marked urgent says so before its heading, and no other request does", () => {
  const raw = { title: "t", summary: "", blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] };
  assert.equal(holdView({ ...raw, urgent: true }, words).urgent, true);
  assert.equal(holdView(raw, words).urgent, undefined);
  const card = h("div", { cls: "askc" }, h("div", { cls: "askby" }, h("i", null)), h("div", null, h("b", null, "Add Ben?")));
  assert.match(JSON.stringify(vak(card, "agt_1", "Mira", true)), /"Urgent".*Add Ben\?/);
  assert.doesNotMatch(JSON.stringify(vak(card, "agt_1", "Mira")), /Urgent/);
});
