// Why the engine failed, as a chat may show it (modules/engine/said.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { UNSHOWN, engineSaid } from "../said.ts";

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
