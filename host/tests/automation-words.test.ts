// Which automations an agent may save or start without a question after it read something closed: only those whose every step with words is looked at again when it runs.
import assert from "node:assert/strict";
import test from "node:test";
import { registry } from "../../generated/registry.ts";
import type { Defs } from "../../packages/contracts/src/jsonschema.ts";
import { automationAnswers, backInto } from "../src/gateway/automation-words.ts";
import { savedAutomation } from "../src/daemon/saved-automation.ts";

const defs = registry.$defs as unknown as Defs;
const node = (key: string, input: object, more: object = {}): object => ({ id: "s", key, input, ...more });
const post = node("post_message", { threadId: "thr_1", text: "310k" });
const saves = (...nodes: object[]): boolean => automationAnswers("automations.create", { name: "n", definition: { triggers: [{ key: "manual" }], nodes } }, "usr_olivia", defs, undefined);

test("a post, a task and a mail are looked at when they run, so saving them asks nothing", () => {
  assert.equal(saves(post), true);
  assert.equal(saves(node("create_task", { title: "310k" })), true);
  assert.equal(saves(node("send_email", { to: ["lee@known.test"], subject: "Hi", body: "310k" })), true);
});

test("a step that writes where nobody looks again is asked about, also behind one that is held", () => {
  const open: [string, object][] = [
    ["files.create", { folderId: "fld_1", name: "a.md", content: { text: "310k" } }],
    ["records.create", { type: "contact", fields: { name: "310k" } }],
    ["sheet.add_rows", { fileId: "fil_1", rows: [["310k"]] }],
    ["google.docs.create_document", { title: "310k" }],
    ["call_automation", { automationId: "aut_1", input: { text: "310k" } }],
    ["ai", { prompt: "310k" }],
    ["send_email", { to: ["lee@known.test"], subject: "Hi", body: "310k", draftOnly: true }],
    ["no_such_step", {}],
  ];
  for (const [key, input] of open) {
    assert.equal(saves(node(key, input)), false, key);
    assert.equal(saves(post, node(key, input)), false, `${key} after a post`);
    assert.equal(saves(node("loop", { steps: [node(key, input)] })), false, `${key} in a loop`);
  }
});

test("a step that only names things carries no words", () => {
  assert.equal(saves(node("files.share", { fileId: "fil_1", subject: { kind: "person", id: "usr_tess" }, level: "view" })), true);
  assert.equal(saves(node("files.share", { fileId: "fil_1", subject: { kind: "person", id: "usr_tess" }, level: "view" }, { ai: { prompt: "310k" } })), false, "its instructions to AI are words too");
});

test("a copy is judged by the steps it copies, and one nobody knows is asked about", () => {
  const copy = (nodes: object[] | undefined): boolean =>
    automationAnswers("automations.create", { name: "n", copyOf: "aut_1" }, "usr_olivia", defs, () => nodes && { nodes, onlyFor: () => false });
  assert.equal(copy([post]), true);
  assert.equal(copy([node("files.create", { name: "310k" })]), false);
  assert.equal(copy(undefined), false);
});

test("starting one with words asks nothing only while its owner alone may open it", () => {
  const starts = (row: object | undefined, opens: string[] = [], nodes: object[] = [post]): boolean => {
    const db = { all: () => (row ? [{ kind: "personal", owner_id: "usr_olivia", followers: "[]", definition: JSON.stringify({ nodes }), ...row }] : []) };
    return automationAnswers("automations.run", { automationId: "aut_1", payload: { text: "310k" } }, "usr_olivia", defs, (id) => savedAutomation(db, id, () => ["usr_olivia", "usr_noah"], (p) => opens.includes(p)));
  };
  assert.equal(starts({}), true);
  assert.equal(starts({}, [], [node("files.create", { name: "{{ trigger.input.text }}" })]), false, "the step is not held");
  assert.equal(starts({}, ["usr_noah"]), false, "Noah may open it");
  assert.equal(starts({ followers: '["usr_noah"]' }), false, "Noah follows it");
  assert.equal(starts({ kind: "company" }), false);
  assert.equal(starts({ owner_id: "usr_noah" }), false);
  assert.equal(starts(undefined), false);
});

test("any other action is not answered here", () => {
  assert.equal(automationAnswers("automations.promote", { automationId: "aut_1" }, "usr_olivia", defs, undefined), false);
});

const record = (name: string, more: object = {}): object => node("records.create", { type: "contact", fields: { name }, ...more });
const file = (folderId: string, text: string): object => node("files.create", { folderId, name: "a.md", content: { text } });

test("a change that leaves every step as it was puts no words in them", () => {
  const changes = (was: object[], now: object[]): boolean =>
    automationAnswers("automations.update", { automationId: "aut_1", definition: { triggers: [{ key: "manual" }], nodes: now } }, "usr_olivia", defs, () => ({ nodes: was, onlyFor: () => true }));
  assert.equal(changes([record("o")], [{ input: { fields: { name: "o" }, type: "contact" }, key: "records.create", id: "s" }]), true, "only written in another order");
  assert.equal(changes([record("o")], [record("310k")]), false);
  assert.equal(changes([record("o")], [record("o"), record("o")]), false, "one more step");
  assert.equal(changes([post, file("fld_1", "{{ s.text }}")], [node("post_message", { threadId: "thr_1", text: "new" }), file("fld_1", "{{ s.text }}")]), false, "another step hands it new words");
});

test("what was read in a thing may go back into that thing, and nowhere else", () => {
  const back = (now: object[], was: object[] | undefined): string[] =>
    backInto("automations.update", { automationId: "aut_1", definition: { nodes: now } }, defs, () => was && { nodes: was, onlyFor: () => true });
  assert.deepEqual(back([file("fld_1", "new")], [file("fld_1", "old")]), ["automation:aut_1"]);
  assert.deepEqual(back([file("fld_2", "new")], [file("fld_1", "old")]), [], "another folder");
  assert.deepEqual(back([record("new")], [record("old")]), ["automation:aut_1"]);
  assert.deepEqual(back([record("rec_2")], [record("rec_1")]), [], "tied to another record");
  assert.deepEqual(back([record("lee@other.test")], [record("lee@known.test")]), [], "another address");
  assert.deepEqual(back([record("new")], [post]), [], "a step that was not there");
  assert.deepEqual(back([file("fld_1", "new"), { ...record("x"), id: "t" }], [file("fld_1", "old")]), [], "one step more");
  assert.deepEqual(back([node("no_such_step", {})], [post]), []);
  assert.deepEqual(back([file("fld_1", "new")], undefined), []);
  assert.deepEqual(back([file("fld_2", "new"), file("fld_1", "old")], [file("fld_1", "old")]), [], "two steps with one name");
  assert.deepEqual(backInto("files.write", { fileId: "fil_1", content: { text: "x" } }, defs, undefined), ["file:fil_1"]);
  assert.deepEqual(backInto("files.copy", { fileId: "fil_1", toFolderId: "fld_2" }, defs, undefined), []);
  assert.deepEqual(backInto("automations.promote", { automationId: "aut_1", definition: { nodes: [] } }, defs, () => ({ nodes: [], onlyFor: () => true })), []);
  assert.deepEqual(backInto("automations.create", { copyOf: "aut_1" }, defs, undefined), []);
});
