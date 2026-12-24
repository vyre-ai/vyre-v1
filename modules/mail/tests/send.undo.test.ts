// Undo send: mail.send holds a message for a few seconds and mail.send_cancel takes it back before it leaves. A cancel inside the window sends nothing; after the window it is refused in plain words; the sender or a person
// over them may do it and nobody else; a restart in the window still sends once. Each test fails when its protection is taken out.
import test from "node:test";
import assert from "node:assert/strict";
import { send } from "../handlers/send.ts";
import type { SendIn } from "../handlers/send.ts";
import { sendCancel } from "../handlers/undo.ts";
import { codeOf, contractErrors } from "../fixtures/harness.ts";
import { NOW, rig, row, sendIn } from "./send.rig.test.ts";
import type { Rig } from "./send.rig.test.ts";

const SEC = 1000;
const due = (r: Rig, n = 0): SendIn => r.scheduled[n]!.input as unknown as SendIn;
const as = (r: Rig, id: string, kind: "person" | "agent" = "person", manage = false) => ({
  ...r.ctx,
  principal: { kind, id },
  authorize: (a: { perm: string | null; level: string }) =>
    ({ effect: a.level === "manage" && !manage ? "deny" : "allow", ...(manage ? {} : { reason: "no_grant" }) }) as never,
});
async function refusedWith(f: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await f();
  } catch (e) {
    const err = e as { error?: { code?: string; message?: string }; code?: string; message?: string };
    return { code: err.error?.code ?? err.code ?? "?", message: err.error?.message ?? err.message ?? "" };
  }
  return { code: "none", message: "" };
}

test("holdFor queues the send for that long and says when it leaves; nothing goes to the provider yet", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  assert.equal(out.status, "queued");
  assert.equal(out.holdUntil, NOW + 10 * SEC);
  assert.equal(r.scheduled[0]!.at, NOW + 10 * SEC);
  assert.equal(r.sent().length, 0);
  assert.equal(row(r, out.messageId ?? "")!.status, "queued");
  assert.deepEqual(contractErrors("mail.send", "out", out), []);
  assert.equal(due(r).holdFor, undefined, "the call that brings it back carries no hold, or it would wait forever");
});

test("the hold is 10 seconds for a person at a screen, and none for an agent, an automation, or a call that names no screen", async () => {
  const screen = rig({ origin: "user" });
  const a = await send(screen.ctx, sendIn());
  assert.equal(a.status, "queued");
  assert.equal(a.holdUntil, NOW + 10 * SEC);
  assert.equal((await send(rig({ origin: "user" }).ctx, sendIn({ holdFor: 0 }))).status, "sent", "0 sends now");
  assert.equal((await send(rig().ctx, sendIn())).status, "sent", "no screen, no hold");
  const agent = rig({ origin: "user", principal: { kind: "agent", id: "agt_helper1" } });
  assert.equal((await send(agent.ctx, sendIn())).status, "sent", "an agent's send is not held for undo unless asked");
  const auto = rig({ origin: "automation:aut_x", principal: { kind: "service", id: "svc_automations" } });
  assert.equal((await send(auto.ctx, sendIn())).status, "sent");
});

test("a hold above 30 seconds, below 0 or not whole is refused", async () => {
  const r = rig();
  for (const holdFor of [31, -1, 2.5])
    assert.equal(
      (await refusedWith(() => send(r.ctx, sendIn({ holdFor })))).code,
      "validation.bad_input",
      String(holdFor),
    );
  assert.equal((await send(r.ctx, sendIn({ holdFor: 30 }))).status, "queued");
});

test("a cancel inside the window sends nothing, now or when its time comes", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  r.goto(NOW + 4 * SEC);
  const back = await sendCancel(r.ctx, { messageId: out.messageId ?? "" });
  assert.deepEqual(back, { messageId: out.messageId, status: "cancelled" });
  assert.deepEqual(contractErrors("mail.send_cancel", "out", back), []);
  assert.equal(row(r, out.messageId ?? "")!.status, "cancelled");
  assert.equal(r.h.rows(`SELECT * FROM mail_send_tick WHERE id = ?`, out.messageId).length, 0, "the speed slot is given back");
  assert.equal(r.h.named("message.send_cancelled").length, 1);
  // the scheduled call still comes at its time: it finds the message cancelled and sends nothing
  r.goto(NOW + 10 * SEC);
  const later = await send(r.ctx, due(r));
  assert.equal(later.status, "suppressed");
  assert.equal(later.note, "Cancelled before it went out.");
  assert.equal(r.sent().length, 0);
  assert.equal(row(r, out.messageId ?? "")!.status, "cancelled");
});

test("a cancel after the window is refused in plain words, and the message goes out", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  r.goto(NOW + 10 * SEC);
  const late = await refusedWith(() => sendCancel(r.ctx, { messageId: out.messageId ?? "" }));
  assert.equal(late.code, "validation.precondition_failed");
  assert.equal(late.message, "The time to undo this has passed. It is on its way.");
  assert.equal((await send(r.ctx, due(r))).status, "sent");
  assert.equal(r.sent().length, 1);
  const gone = await refusedWith(() => sendCancel(r.ctx, { messageId: out.messageId ?? "" }));
  assert.equal(gone.message, "It has already gone out, so it cannot be undone.");
});

test("a restart in the window still sends once: the waiting message is in the database, and the scheduled call run twice sends one email", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  // the process stops here; what survives is the row and the stored call. Undo still works from the row alone.
  assert.equal(row(r, out.messageId ?? "")!.status, "queued");
  r.goto(NOW + 10 * SEC);
  assert.equal((await send(r.ctx, due(r))).status, "sent");
  // the scheduler hands the same call over again after the restart
  const again = await send(r.ctx, due(r));
  assert.equal(r.sent().length, 1, "one email, not two");
  assert.equal(again.status, "sent");
  assert.equal(row(r, out.messageId ?? "")!.status, "sent");
});

test("a restart in the window does not stop an undo", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  r.goto(NOW + 9 * SEC);
  assert.equal((await sendCancel(r.ctx, { messageId: out.messageId ?? "" })).status, "cancelled");
  r.goto(NOW + 10 * SEC);
  await send(r.ctx, due(r));
  await send(r.ctx, due(r));
  assert.equal(r.sent().length, 0);
});

test("undoing twice is the same as once", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  await sendCancel(r.ctx, { messageId: out.messageId ?? "" });
  assert.equal((await sendCancel(r.ctx, { messageId: out.messageId ?? "" })).status, "cancelled");
  assert.equal(r.h.named("message.send_cancelled").length, 1);
});

test("only the sender, or a person who manages the mailbox, can undo; another person and an agent cannot", async () => {
  const r = rig();
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  const id = out.messageId ?? "";
  const stranger = await refusedWith(() => sendCancel(as(r, "usr_stranger") as never, { messageId: id }));
  assert.equal(stranger.code, "permission.no_grant");
  assert.equal(stranger.message, "Only the person who sent this, or someone who manages the mailbox, can undo it.");
  const agent = await refusedWith(() => sendCancel(as(r, "agt_helper1", "agent", true) as never, { messageId: id }));
  assert.equal(agent.code, "permission.no_grant", "an agent is never over anyone, even with the right");
  assert.equal(row(r, id)!.status, "queued", "refused means nothing changed");
  assert.equal((await sendCancel(as(r, "usr_boss", "person", true) as never, { messageId: id })).status, "cancelled");
});

test("the sender can undo, and so can the person an agent sent it for", async () => {
  const r = rig({ principal: { kind: "agent", id: "agt_helper1" } });
  r.ctx.actingFor = "usr_maya01";
  const out = await send(r.ctx, sendIn({ holdFor: 10 }));
  const maya = { ...as(r, "usr_maya01"), actingFor: undefined };
  assert.equal((await sendCancel(maya as never, { messageId: out.messageId ?? "" })).status, "cancelled");
});

test("a message that is not there, or is not a queued one, is told so", async () => {
  const r = rig();
  assert.equal((await refusedWith(() => sendCancel(r.ctx, { messageId: "eml_nothere" }))).code, "validation.not_found");
  assert.equal((await refusedWith(() => sendCancel(r.ctx, { messageId: "nope" }))).code, "validation.bad_input");
  const sent = await send(r.ctx, sendIn());
  assert.equal(
    (await refusedWith(() => sendCancel(r.ctx, { messageId: sent.messageId ?? "" }))).message,
    "It has already gone out, so it cannot be undone.",
  );
  assert.ok(codeOf);
});
