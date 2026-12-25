// Why the engine failed, as a chat may show it (lib/engine-said.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { UNSHOWN, engineSaid, safeReason } from "../engine-said.ts";

test("a known reason is said in Vyre's own words", () => {
  for (const [printed, said] of [
    ["Error: ENOSPC: no space left on device, write '/srv/x'", "The server's disk is full."],
    ["connect ECONNREFUSED 10.0.3.14:8443", "The AI service could not be reached."],
    ["API Error: 400 tools: Tool names must be unique.", "The AI service did not accept the list of tools."],
    ["API Error: 400 Could not process image", "The AI service could not read a picture or file in this chat."],
  ] as const)
    assert.equal(engineSaid(printed), said);
});

test("no reason stays no reason: silence, Vyre's own stand-in, a number, a bare code", () => {
  for (const none of [
    undefined,
    "",
    "  \n ",
    "The engine ended before it answered.",
    "the engine reported an error",
    "the engine exited with code 137",
    "claude exited with code 1",
    "error_during_execution",
  ])
    assert.equal(engineSaid(none), undefined, String(none));
});

test("no word the program printed is ever shown, known reason or not", () => {
  for (const printed of [
    'tool result too long: "Mia, we will let Noah go on Friday"',
    "cannot open /Users/dana/My Clients/Acme Merger/term sheet.docx",
    "ENOENT Acme Merger/terms.docx",
    "getaddrinfo ENOTFOUND vault.internal.acme.com",
    "refused key abcdefghijklmnopqrstuvwxyz",
    "EACCES: permission denied, open 'Noah.docx'",
  ]) {
    const said = engineSaid(printed);
    assert.ok(said !== undefined && said.endsWith("."), printed);
    assert.doesNotMatch(said, /Noah|Mia|Acme|dana|abcdef|docx|ENO/i, printed);
  }
  assert.equal(engineSaid("something new went wrong"), UNSHOWN);
});

test("a failure Vyre did not name itself is never shown in its own words", () => {
  for (const [code, message] of [
    ["ENOENT", "ENOENT: no such file or directory, open '/srv/space/scratch/usr_olivia/terms.docx'"],
    ["EEXIST", "Olivia's folder is in the way"],
    ["ERR_SQLITE_ERROR", "constraint failed: Olivia earns 90000"],
    ["42P01", "relation olivia_salary does not exist"],
    ["insufficient_quota", "The key of Olivia has no money left"],
    ["", "Olivia's file could not be read"],
  ] as const)
    assert.equal(safeReason(code, message), UNSHOWN, code);
});

test("a system error or a folder on the server is not shown under Vyre's own codes either", () => {
  for (const message of [
    "EEXIST: file already exists, mkdir '/srv/space/scratch/usr_olivia/home'",
    "spawn /home/olivia/bin/claude ENOENT",
    "could not open C:\\Users\\Olivia\\terms.docx",
    "could not open ~/Olivia/terms.docx",
    "EACCES: permission denied, open 'Olivia.docx'",
  ])
    for (const code of ["engine.account_unavailable", "engine.closed", "permission.no_grant", "validation.not_found", "no_account"])
      assert.doesNotMatch(safeReason(code, message), /olivia|srv/i, `${code} ${message}`);
  assert.equal(safeReason("engine.account_unavailable", "ENOSPC: no space left on device, mkdir '/srv/x'"), "The server's disk is full.");
});

test("what git or the tools' link printed is not shown", () => {
  for (const code of ["engine.git_failed", "engine.mcp_unavailable"])
    assert.equal(safeReason(code, "could not merge: Olivia's terms differ"), UNSHOWN, code);
});

test("Vyre's own sentences stay as they are, with a web address or a hook's words in them", () => {
  for (const [code, message] of [
    ["engine.account_unavailable", "The account's key is not in the Vault."],
    ["engine.account_unavailable", "The key may only be sent to https://api.example.com/v1/chat."],
    ["engine.timeout", "The engine stopped answering."],
    ["provider.filtered", "The provider declined to answer."],
    ["provider.bad_address", "This endpoint has no address."],
    ["permission.no_grant", "This agent may not use that key."],
    ["agent_gone", "That agent is not here any more."],
    ["asker_gone", "The person who asked for this can no longer use this Space, so it did not run."],
    ["agent_paused", "This agent is paused."],
    ["no_asker", "No person asked for this, so it did not run."],
    ["host_lost", "The server stopped while this ran."],
    ["hook_blocked", "A hook stopped this: do not change /etc/app/config."],
  ] as const)
    assert.equal(safeReason(code, message), message, code);
});
