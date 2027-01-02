import { test } from "node:test";
import assert from "node:assert/strict";
import { headingOf, waitsForTyping } from "./command.ts";

test("the command is not said twice: the heading drops the repeat", () => {
  assert.equal(headingOf("Run `open -a Slack`", "open -a Slack"), "Run this command?");
  assert.equal(headingOf("open -a Slack", "open -a Slack"), "Run this command?");
  assert.equal(headingOf("I need Slack open to read the thread: open -a Slack", "open -a Slack"), "I need Slack open to read the thread");
  assert.equal(headingOf("To open Slack for you.", "open -a Slack"), "To open Slack for you.");
});

test("a box to type in shows only when the command asks", () => {
  for (const asked of ["Password:", "[sudo] password for sam:", "Enter passphrase for key '/x':", "Overwrite? ", "Proceed [y/N]", "Are you sure you want to continue connecting (yes/no/[fingerprint])?"]) assert.ok(waitsForTyping(asked), asked);
  for (const quiet of ["", "Opening Slack", "done.", "password updated", "total 12:\nfile"]) assert.ok(!waitsForTyping(quiet), quiet);
});
