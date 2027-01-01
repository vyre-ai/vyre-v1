import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registry } from "../generated/registry.ts";
import { ANSWERED, CHECKED, GUEST_ANSWERED } from "../host/src/gateway/words-answered.ts";
import { free } from "./support/words-carry.ts";
import { LET_THROUGH } from "./support/words-let-through.ts";
import { NO_WORDS } from "../modules/tasks/handlers/read-words.ts";

const capabilities = new Map((registry.capabilities as readonly { name: string; effects: string }[]).map((c) => [c.name, c]));

const carrying = (registry.capabilities as readonly { name: string; effects: string; input?: unknown }[]).filter((c) => c.effects !== "read" && free(c.input, registry.$defs));

test("every action that can carry text is checked, checks itself, or is written down as let through", () => {
  const nobody = carrying.map((c) => c.name).filter((n) => !CHECKED.has(n) && !ANSWERED.has(n) && !LET_THROUGH.has(n));
  assert.deepEqual(nobody, [], "decide for each: CHECKED (words-answered.ts) when its words reach other readers, else test/support/words-let-through.ts");
});

test("no action is on two lists, and no list names an action that is gone", () => {
  for (const name of [...CHECKED, ...LET_THROUGH]) assert.ok(capabilities.has(name), `${name} is no longer an action`);
  for (const name of CHECKED) assert.equal(ANSWERED.has(name) || LET_THROUGH.has(name), false, name);
  for (const name of LET_THROUGH) assert.equal(ANSWERED.has(name), false, name);
});

test("every action that skips the question is an action that exists and changes something", () => {
  for (const name of ANSWERED.keys()) {
    const found = capabilities.get(name);
    assert.ok(found, `${name} is on the list but there is no such action`);
    assert.notEqual(found.effects, "read", `${name} only reads, so it needs no line`);
  }
});

test("an action that was proven to carry closed words is asked about", () => {
  // each of these showed a shut-out person the words, when an agent ran it in a real chat
  const open = ["records.create", "records.update", "records.comments.add", "chat.helper.start", "files.rename", "files.comments.add", "projects.overview_doc.save", "goals.create", "sheets.create"];
  for (const name of open) {
    assert.ok(capabilities.has(name), `${name} is no longer an action`);
    assert.equal(CHECKED.has(name), true, `${name} goes through without a question although it does not check its own words`);
  }
});

test("a task action counts as checking only when the tasks check is in front of it", () => {
  for (const name of ANSWERED.keys()) assert.equal(NO_WORDS.has(name), false, `${name} is let through by the tasks check without looking`);
});

// Where somebody shut out was tried against each line: that test fails when the action stops refusing the words.
const PROOF: ReadonlyArray<[file: string, names: RegExp]> = [
  ["test/outside-words-reuse.live.test.ts", /^(chat\.(edit|make_task|noted|post)|threads\.poke)$/],
  ["test/outside-post.live.test.ts", /^threads\.(close|update)$/],
  ["modules/automations/tests/shown-to.test.ts", /^(automations\.(followers\.add|groups\.create|groups\.rename|set_owner)|templates\.save)$/],
  ["modules/tasks/tests/task-words.test.ts", /^tasks\./],
  ["test/access-reason.live.test.ts", /^access\.request$/],
  ["test/memory-words.live.test.ts", /^memory\.(fact\.correct|page\.put|remember)$/],
];

test("every line has a test that tries it", () => {
  for (const name of ANSWERED.keys()) {
    const file = PROOF.find(([, names]) => names.test(name))?.[0];
    assert.ok(file, `${name} is on the list and no test tries it`);
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.ok(source.includes(name) || source.includes(name.replaceAll(".", "_")), `${file} no longer tries ${name}`);
  }
});

test("saving or changing an automation is asked about: its steps run later and nothing checks them then", () => {
  for (const name of ["automations.create", "automations.update", "automations.draft.save", "automations.promote"]) assert.equal(CHECKED.has(name), true, name);
});

test("a guest's words skip the question only where the test with a guest tries it", () => {
  const source = readFileSync(new URL("../test/outside-post.live.test.ts", import.meta.url), "utf8");
  for (const name of GUEST_ANSWERED) {
    assert.ok(ANSWERED.has(name), name);
    assert.ok(source.includes(name) || source.includes(name.replaceAll(".", "_")), `the guest test no longer tries ${name}`);
  }
  for (const name of ["threads.poke", "chat.noted"]) assert.equal(GUEST_ANSWERED.has(name), false, `${name} carried a guest's words away without a question`);
});

test("a meeting's summary and close-out are asked about after closed reading", () => {
  for (const n of ["meetings.set_summary", "meetings.closeout.propose", "meetings.closeout.edit"]) assert.ok(CHECKED.has(n), n);
});
