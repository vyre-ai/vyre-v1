// A step says what was done; a reader who did not ask reads only words from the fixed list.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generatedCatalog } from "../src/tools/generated-catalog.ts";
import { doneWords, stepClass, stepWords } from "../../lib/plain-words.ts";
import { calledTool, saidTimes, toolSaid } from "../../lib/tool-said.ts";
import { turnStep } from "../../lib/turn-steps.ts";

const DULL = new Set(["Did a step", "Working", "Used a tool", "Using a tool"]);

test("every tool of the catalog says what it did to the person who asked", () => {
  const bad: string[] = [];
  for (const t of generatedCatalog().catalog.all) {
    const lines = [doneWords(t.name, undefined, undefined, true), stepWords(t.name, undefined, true)];
    if (lines.some((s) => DULL.has(s) || s.includes("_") || !/^\p{Lu}/u.test(s))) bad.push(`${t.name}: ${lines.join(" / ")}`);
  }
  assert.deepEqual(bad, []);
});

const LOOKS = /^(Looked|Read|Searched|Checked|Compared|Previewed|Counted|Used) /;
// these only look, and the sentence is still true: a test was run, a file was made, a page was opened
const FAIR_READS = new Set([
  "audit_export", "connectors_export", "engine_use_policy_export", "logs_export", "memory_export_markdown", "records_export",
  "connections_test", "connectors_test", "members_sso_test", "providers_test", "steps_test", "automations_open_document", "automations_open_mcp",
]);
// these write down what they found, and what they did is a check
const FAIR_CHECKS = new Set(["backup_verify", "company_check", "mail_domain_check", "records_gap_check", "talk_space_check"]);

test("a tool that only looks never reads as a deed, and a deed never reads as a look", () => {
  const registry = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as { capabilities: { name: string; effects: string }[] };
  const effects = new Map(registry.capabilities.map((c) => [c.name.replaceAll(".", "_"), c.effects]));
  const bad: string[] = [];
  let seen = 0;
  for (const t of generatedCatalog().catalog.all) {
    const kind = effects.get(t.name);
    if (kind === undefined) continue;
    seen += 1;
    for (const mine of [true, false]) {
      const { done } = toolSaid(t.name, mine);
      // "Worked on email" and "Used a tool" are the closed words a colleague reads for anything
      if (!mine && /^(Worked on|Used) /.test(done)) continue;
      const looks = LOOKS.test(done);
      if (kind === "read" ? !looks && !FAIR_READS.has(t.name) : looks && !/^Used /.test(done) && !FAIR_CHECKS.has(t.name)) bad.push(`${t.name} (${kind}): ${done}`);
    }
  }
  assert.ok(seen > 1000, `only ${seen} tools were compared`);
  assert.deepEqual(bad, []);
});

test("a colleague cannot tell a Vault key, an outside app and an invented tool apart", () => {
  const names = ["vault_use", "mcp__vyre__vault_use", "mcp__hubspot__contacts_list", "hubspot.contacts_list", "mcp__crm__dana_smith_file", "mcp__other__read_x", "other.read_x", "dana_smith_lookup", "read_dana_secrets", "mail_dana", "constructor", "constructor_list", "mcp__constructor__run"];
  for (const name of names) {
    assert.deepEqual([doneWords(name), stepWords(name)], ["Used a tool", "Using a tool"], name);
    for (const state of ["done", "running"])
      assert.equal(turnStep({ id: "1", name, state }, false).say, state === "done" ? "Used a tool" : "Using a tool", name);
    assert.equal(typeof doneWords(name, undefined, undefined, true), "string", name);
  }
});

test("the person who asked reads the outside app and what was done with it", () => {
  assert.equal(turnStep({ id: "1", name: "mcp__hubspot__list_contacts", state: "done" }, true).say, "Used HubSpot: list contacts");
  assert.equal(stepWords("mcp__other__read_x", undefined, true), "Using Other: read x");
  assert.equal(turnStep({ id: "1", name: "mail_message_search", state: "done" }, true).say, "Searched your email");
  assert.equal(turnStep({ id: "1", name: "mail_message_search", state: "done" }, false).say, "Searched email");
  assert.equal(turnStep({ id: "1", name: "mcp__other__Read", state: "done", touched: "x.txt" }, true).say, "Used Other: read");
});

test("files, commands, web and helpers keep their sentences, and the kind of a step does not change", () => {
  assert.equal(doneWords("mcp__vyre__files_read"), "Read files");
  assert.equal(doneWords("command"), "Ran a command");
  assert.equal(stepWords("command"), "Running a command");
  assert.equal(stepWords("WebSearch"), "Searching the web");
  assert.equal(stepWords("Agent"), "Working with a helper");
  assert.equal(stepClass("mcp__other__read_x"), "Tool");
  assert.equal(stepClass("mcp__vyre__mail_message_search"), "Tool");
});

test("use_tool is named by the tool it runs, and only a plain name counts", () => {
  assert.equal(calledTool("mcp__vyre__use_tool", { name: "mail_message_get" }), "mcp__vyre__mail_message_get");
  assert.equal(calledTool("vyre.use_tool", { name: "vault_use" }), "vyre.vault_use");
  assert.equal(calledTool("mcp__vyre__use_tool", { name: "Read the file" }), "mcp__vyre__use_tool");
  assert.equal(calledTool("mcp__other__use_tool", { name: "vault_use" }), "mcp__other__use_tool");
});

test("the same step several times in a row is one line", () => {
  assert.equal(saidTimes("Read an email", 3), "Read 3 emails");
  assert.equal(saidTimes("Searched your email", 2), "Searched your email, 2 times");
  assert.equal(saidTimes("Read an email", 1), "Read an email");
});
