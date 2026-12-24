// A lasting yes needs every field read, so what an email or text step really sends must have no field the rule does not know.
import test from "node:test";
import assert from "node:assert/strict";
import { ADAPTERS } from "../handlers/control.ts";
import { unknownFields } from "../../../lib/step-fields.ts";

test("what an email or text step really sends has no field Vyre does not know, record and all", () => {
  const record = "rec_0123456789abcdef0123456789abcdef";
  for (const [key, input] of [
    ["send_email", { mailboxId: "mbx_1", to: ["a@b.test"], cc: ["c@b.test"], subject: "Hi", body: "Hello", fileIds: ["fil_1"], recordId: record }],
    ["send_sms", { numberId: "num_1", to: "+14155550100", body: "Hi", mediaFileIds: ["fil_1"], recordId: record, sendAtOnce: true }],
  ] as const) {
    const sent = ADAPTERS[key]!.input!(input, {} as never, { key: "run:step", trigger: null } as never);
    assert.deepEqual(unknownFields(sent, key === "send_email" ? "mail.send" : "telephony.send_sms"), [], key);
  }
});
