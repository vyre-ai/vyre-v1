// What a person reads when a message did not go out: fixed words for access and faults, never what the server knew about somebody else.
// @reads /ui/src/v2/send-why.ts /lib/words/errors.ts
import test from "node:test";
import assert from "node:assert/strict";
import { notSentReason } from "./send-why.ts";

const TOLD = "Dana Whitfield closed Payroll 2027, key sk-live-12345 at /root/space/db.sqlite";

for (const code of ["permission.denied", "permission.no_grant", "permission.new_thing", "auth.unauthenticated", "auth.new_thing", "internal.unexpected", "internal.new_thing", "provider.auth", "provider.new_thing", "timeout.deadline", "network"])
  test(`the server's own words are not shown for ${code}`, () => {
    const line = notSentReason({ code, sentence: TOLD, message: TOLD });
    assert.ok(line.length > 10, line);
    for (const word of ["Dana", "Payroll", "sk-live", "/root"]) assert.equal(line.includes(word), false, line);
  });

test("a failure nobody named shows the general words, not its message", () => {
  assert.equal(notSentReason(new Error(TOLD)).includes("Dana"), false);
});
