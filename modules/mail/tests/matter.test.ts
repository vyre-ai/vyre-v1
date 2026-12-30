// mail.matter (ticket 630): who an email really goes to, and the subjects it is about.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matter } from "../handlers/matter.ts";

const rows: Record<string, Record<string, unknown>> = {
  msg_draft: { id: "msg_draft", status: "draft", draftedByAgent: "agt_a", toAddresses: '[{"address":"real@example.com"}]', ccAddresses: '[{"address":"copy@example.com"}]', subject: "Re: The visit" },
  msg_old: { id: "msg_old", subject: "Your invoice" },
};
const ctx = {
  principal: { kind: "service", id: "svc_host" },
  trace: { traceId: "t" },
  db: {
    all: (sql: string, id: string) => (sql.includes("mail_body") ? [{ bcc: '[{"address":"hidden@example.com"}]' }] : rows[id] ? [rows[id]] : []),
  },
} as never;

test("an agent's saved draft is read as it is stored, copies and hidden copies too", async () => {
  const got = await matter(ctx, { send: { draftId: "msg_draft", to: [{ address: "shown@example.com" }], subject: "Other" } });
  assert.deepEqual(got, { to: ["real@example.com", "copy@example.com", "hidden@example.com"], subjects: ["the visit"] });
});

test("a reply is also about the subject of the mail it answers", async () => {
  const got = await matter(ctx, { send: { to: [{ address: "a@example.com" }], subject: "New words", replyToMessageId: "msg_old" } });
  assert.deepEqual(got.subjects, ["new words", "your invoice"]);
});

test("only the server may ask who a message goes to", async () => {
  const member = { ...(ctx as object), principal: { kind: "person", id: "usr_noah" } } as never;
  await assert.rejects(matter(member, { send: { draftId: "msg_draft" } }));
});
