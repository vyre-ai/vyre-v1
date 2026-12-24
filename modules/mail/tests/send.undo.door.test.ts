// Undo send through the real invoke pipeline, as a sender who holds only `use` on the mailbox: mail.send needs use, so mail.send_cancel must not ask for more or the sender is refused before the handler can see that
// the message is theirs. The pipeline's authorize here allows view and use and denies anything above, so a capability that asks for edit fails these tests.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { draft } from "../handlers/drafts.ts";
import { messageGet } from "../handlers/extra/messages.ts";
import { sendIn } from "./send.rig.test.ts";
import { AGENT, PERSON, stack } from "./send.gate.test.ts";

const DENY = { effect: "deny", reason: "role_lacks_permission", steps: [], obligations: [], decisionId: "dec_usetest01" };
const ALLOW = { effect: "allow", reason: "ok", steps: [], scope: undefined, obligations: [], decisionId: "dec_usetest02" };
/** A holder of use: the stand-in for a kernel that has granted use on the mailbox and nothing more. */
const useOnly = (req: { action: { level: string } }) =>
  req.action.level === "view" || req.action.level === "use" ? ALLOW : DENY;

const level = (cap: string): string => (registry.capabilities as unknown as Array<{ name: string; level: string }>).find((c) => c.name === cap)!.level;

test("mail.send_cancel asks for the same level as mail.send, so a sender with use reaches the handler", () => {
  assert.equal(level("mail.send_cancel"), level("mail.send"));
  assert.equal(level("mail.send_cancel"), "use");
});

test("through the pipeline, a sender with use alone sends with a hold and takes it back", async () => {
  const s = stack({ origin: "user" }, useOnly);
  const sent = await s.invoke("mail.send", sendIn({ holdFor: 10 }), s.as(PERSON, { origin: "user" }));
  assert.equal(sent.status, "ok", JSON.stringify(sent).slice(0, 300));
  const messageId = String((sent as { output: { messageId: string } }).output.messageId);
  assert.equal(s.r.sent().length, 0);
  const back = await s.invoke("mail.send_cancel", { messageId }, s.as(PERSON, { origin: "user" }));
  assert.equal(back.status, "ok", JSON.stringify(back).slice(0, 300));
  assert.deepEqual((back as { output: unknown }).output, { messageId, status: "cancelled" });
});

test("through the pipeline, an agent acting for its sender may undo it; a different person with use may not", async () => {
  const s = stack({ origin: "user" }, useOnly);
  const sent = await s.invoke("mail.send", sendIn({ holdFor: 10 }), s.as(PERSON, { origin: "user" }));
  const messageId = String((sent as { output: { messageId: string } }).output.messageId);
  await assert.rejects(
    s.invoke("mail.send_cancel", { messageId }, s.as({ kind: "person", id: "usr_other01" }, { origin: "user" })),
    (e: unknown) => (e as { error?: { code?: string } }).error?.code === "permission.no_grant",
    "someone else with use is stopped by the handler, not by the pipeline",
  );
  assert.equal(s.r.h.rows(`SELECT status FROM mail_message WHERE id = ?`, messageId)[0]!.status, "queued");
  const agent = await s.invoke("mail.send_cancel", { messageId }, s.as(AGENT, { actingFor: PERSON.id }));
  assert.equal(agent.status, "ok", JSON.stringify(agent).slice(0, 300));
  assert.equal(s.r.h.rows(`SELECT status FROM mail_message WHERE id = ?`, messageId)[0]!.status, "cancelled");
});

/** A saved draft and the stamp of it, as the page read it. */
async function savedDraft(s: ReturnType<typeof stack>) {
  const { draftId } = await draft(s.r.ctx, { mailboxId: sendIn({}).mailboxId, to: [{ address: "pat@north.test" }], subject: "Seats", text: "Thirty days.", idempotencyKey: "w1" });
  return { draftId, stamp: (await messageGet(s.r.ctx, { messageId: draftId })).stamp! };
}
const saved = (s: ReturnType<typeof stack>, cap: string) => s.commits.filter((c) => c.cap === cap).flatMap((c) => c.events).filter((e) => (e as { type: string }).type === "mail_draft.saved").length;

test("through the pipeline, Undo of a read draft answers that it worked and says the draft is back", async () => {
  const s = stack({ origin: "user" }, useOnly);
  const { draftId, stamp } = await savedDraft(s);
  const sent = await s.invoke("mail.send", sendIn({ draftId, stamp, to: [{ address: "pat@north.test" }], subject: "Seats", text: "Thirty days.", holdFor: 10 }), s.as(PERSON, { origin: "user" }));
  assert.equal(sent.status, "ok", JSON.stringify(sent).slice(0, 300));
  const back = await s.invoke("mail.send_cancel", { messageId: draftId }, s.as(PERSON, { origin: "user" }));
  assert.equal(back.status, "ok", JSON.stringify(back).slice(0, 300));
  assert.equal(saved(s, "mail.send_cancel"), 1);
});

test("through the pipeline, a read draft typed over and sent leaves", async () => {
  const s = stack({ origin: "user" }, useOnly);
  const { draftId, stamp } = await savedDraft(s);
  const sent = await s.invoke("mail.send", sendIn({ draftId, stamp, to: [{ address: "pat@north.test" }], subject: "Seats", text: "Typed" }), s.as(PERSON, { origin: "user" }));
  assert.equal(sent.status, "ok", JSON.stringify(sent).slice(0, 300));
  assert.equal(saved(s, "mail.send"), 1);
});
