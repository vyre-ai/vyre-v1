// Approval, denial and timeout of a hold (spec 2.14, ARCH 4.6, golden 7): the sealed approval token, release exactly once, send-back and drop, timeout escalation then drop,
// the email backstop, and the sweep. The neighbours (tasks, runs, scheduler, notifications) are fakes that record their calls.
import { readFileSync } from "node:fs";
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { HOUR, NOW, alice, as, bob, bot, bot2, parkInput } from "../fixtures/seed.ts";
import { recover, sweep } from "../impl.ts";
import { findHold } from "../projections.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";

const svc = { id: "svc_host", kind: "service" as const };
const person = (p: { id: string }, device = "dev_1") => ({ id: p.id, kind: "person" as const, device });
type Parked = { holdId: string; taskId: string };

async function park(h: Harness, over: Record<string, unknown> = {}, who = as(bot)): Promise<Parked> {
  return h.call("gate.park", parkInput(over), who);
}
function claims(h: Harness, p: Parked, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    task: p.taskId,
    hold: p.holdId,
    decision: "dec_1",
    hash: "ph_1",
    by: alice.id,
    forPerson: null,
    device: "dev_1",
    exp: h.now() + 10 * 60_000,
    ...over,
  };
}
async function release(
  h: Harness,
  p: Parked,
  over: Record<string, unknown> = {},
  who: { id: string; kind?: "person" | "agent"; device?: string } = person(alice),
): Promise<{ result: unknown }> {
  return h.call(
    "gate.release",
    { holdId: p.holdId, taskId: p.taskId, approvalToken: h.sealToken(claims(h, p, over)) },
    who,
  );
}
async function refused(p: Promise<unknown>, code: string, reason?: string): Promise<void> {
  await assert.rejects(p, (e) => {
    assert.equal(codeOf(e), code);
    if (reason) assert.equal(reasonOf(e), reason);
    return true;
  });
}
const sent = (h: Harness): number => h.callsTo("mail.send").length;

// ---- release ----

test("a yes that only queues the message writes on the task when it leaves; a message that went out writes nothing", async () => {
  const notes = (h: Harness): unknown[] =>
    h.callsTo("tasks.working_notes.set").map((c) => c.input as { key: string }).filter((i) => i.key === "gate.leaves_at");
  const h = harness();
  const at = Date.parse("2030-01-01T08:00:00Z");
  h.callee("mail.send", () => ({ status: "queued", holdUntil: at, messageId: "msg_1" }));
  const p = await park(h);
  await release(h, p);
  assert.deepEqual(notes(h), [{ taskId: p.taskId, key: "gate.leaves_at", value: String(at) }]);
  const now = harness();
  now.callee("mail.send", () => ({ status: "sent", messageId: "msg_2" }));
  await release(now, await park(now));
  assert.deepEqual(notes(now), []);
});

test("whoever says yes to something that runs for someone else is not told what it returned", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_theirs" }));
  // the agent runs on its own account, for nobody: what comes back is not the presser's
  assert.deepEqual(await release(h, await park(h, { actingFor: undefined })), { result: null });
  assert.equal(sent(h), 1, "it was still done");
});

test("a valid approval re-invokes the parked call as its original caller, once, and settles everything", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_1" }));
  const p = await park(h, { runId: "run_1" });
  const before = h.calls.length;
  const r = await release(h, p);
  assert.deepEqual(r, { result: { messageId: "msg_1" } });
  const call = h.calls.slice(before).find((c) => c.cap === "mail.send")!;
  assert.deepEqual(call.input, parkInput().input, "exactly what was held");
  assert.equal(call.opts?.idempotencyKey, p.holdId);
  assert.ok(call.opts?.approvalToken?.startsWith("apv_"));
  assert.equal(call.opts?.onBehalfOf, bot.id, "as the agent that asked, not as the approver");
  const hold = findHold(h.db, p.holdId)!;
  assert.equal(hold.state, "approved");
  assert.equal(hold.decidedBy, alice.id);
  assert.equal(hold.sendingAt, undefined);
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload]),
    [
      [
        "gate.approved",
        {
          holdId: p.holdId,
          act: "send",
          taskId: p.taskId,
          capName: "mail.send",
          agentId: "agt_bot",
          actingFor: alice.id,
          by: alice.id,
        },
      ],
    ],
  );
  assert.equal(h.callsTo("scheduler.cancel").length, 2, "both timers are canceled");
  assert.deepEqual(h.callsTo("runs.resume")[0]!.input, { runId: "run_1", reason: "approval" });
  await refused(release(h, p), "validation.precondition_failed", "not_held");
  assert.equal(sent(h), 1);
});

test("an approval that is not valid for this hold, this person and this device sends nothing", async () => {
  const h = harness();
  h.callee("mail.send", () => ({}));
  const p = await park(h);
  const bad = (name: string, over: Record<string, unknown>, code: string, reason?: string, who = person(alice)) =>
    refused(release(h, p, over, who), code, reason).then(() => name);
  await bad("expired", { exp: h.now() - 1 }, "permission.expired");
  await bad("another task", { task: "tsk_other" }, "validation.precondition_failed", "token_mismatch");
  await bad("another hold", { hold: "hld_other" }, "validation.precondition_failed", "token_mismatch");
  await bad("another decision", { decision: "dec_x" }, "validation.precondition_failed", "token_mismatch");
  await bad("another payload", { hash: "ph_x" }, "validation.precondition_failed", "token_mismatch");
  await bad("given by someone else", { by: bob.id }, "validation.precondition_failed", "token_mismatch");
  await bad("another device", {}, "validation.precondition_failed", "device_mismatch", person(alice, "dev_2"));
  await refused(
    h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken: "nope" }, person(alice)),
    "validation.precondition_failed",
    "bad_token",
  );
  await refused(
    h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken: "apv_garbage" }, person(alice)),
    "validation.precondition_failed",
    "bad_token",
  );
  await refused(
    h.call(
      "gate.release",
      { holdId: p.holdId, taskId: "tsk_other", approvalToken: h.sealToken(claims(h, p)) },
      person(alice),
    ),
    "validation.precondition_failed",
    "task_mismatch",
  );
  await refused(
    h.call(
      "gate.release",
      { holdId: "hld_nothing", taskId: p.taskId, approvalToken: h.sealToken(claims(h, p)) },
      person(alice),
    ),
    "permission.not_found",
  );
  assert.equal(sent(h), 0);
  assert.equal(findHold(h.db, p.holdId)!.state, "held");
  assert.equal(findHold(h.db, p.holdId)!.sendingAt, undefined, "a refused approval leaves no half-sent mark");
});

test("a token without the device is fine for a caller with no device claim", async () => {
  const h = harness();
  h.callee("mail.send", () => ({}));
  const p = await park(h);
  await release(h, p, { device: null }, person(alice, "dev_9"));
  assert.equal(sent(h), 1);
});

test("only people approve, unless the Space names agents for a low-risk act", async () => {
  const h = harness();
  h.callee("mail.send", () => ({}));
  const p = await park(h);
  await refused(
    release(h, p, { by: bot2.id }, { id: bot2.id, kind: "agent", device: "dev_1" }),
    "validation.precondition_failed",
    "people_only",
  );
  assert.equal(sent(h), 0);

  const h2 = harness();
  h2.callee("mail.send", () => ({}));
  await h2.call(
    "gate.rules.set",
    { act: "send", scope: "space", mode: "hold", agentOkFor: "high" },
    { id: "usr_owner" },
  );
  const q = await park(h2);
  await release(h2, q, { by: bot2.id }, { id: bot2.id, kind: "agent", device: "dev_1" });
  assert.equal(findHold(h2.db, q.holdId)!.state, "approved");
  assert.equal(sent(h2), 1);
});

test("nobody approves what they asked for, except an asker approving her own agent", async () => {
  const h = harness();
  h.callee("sites.promote", () => ({ promoted: true }));
  h.callee("sites.get", () => ({ site: { name: "Shop" } }));
  h.callee("identity.whoami", () => ({ roles: ["rol_admin"], groups: [] }));
  const p = await park(
    h,
    {
      capName: "sites.promote",
      act: "site_promote",
      principal: alice,
      actingFor: undefined,
      input: { siteId: "sit_1" },
    },
    as(alice),
  );
  assert.deepEqual(findHold(h.db, p.holdId)!.approver, { kind: "role", id: "rol_admin" });
  await refused(release(h, p, { by: alice.id }), "validation.precondition_failed", "self_approval");
  assert.equal(h.callsTo("sites.promote").length, 0);
  await release(h, p, { by: bob.id }, person(bob));
  assert.equal(h.callsTo("sites.promote").length, 1);
  // an agent's send is approved by the person it works for: that is the asker rule, not self approval
  h.callee("mail.send", () => ({}));
  const q = await park(h, { decisionId: "dec_2" });
  await release(h, q, { decision: "dec_2" });
  assert.equal(findHold(h.db, q.holdId)!.state, "approved");
});

test("a send that fails goes back to held with its error and can be approved again", async () => {
  const h = harness();
  let n = 0;
  h.callee("mail.send", () => {
    n += 1;
    if (n === 1) throw Object.assign(new Error("smtp down"), { error: { message: "The mail server did not answer." } });
    return { messageId: "msg_2" };
  });
  const p = await park(h);
  await assert.rejects(() => release(h, p), /smtp down/);
  let hold = findHold(h.db, p.holdId)!;
  assert.equal(hold.state, "held");
  assert.equal(hold.sendingAt, undefined);
  assert.equal(hold.error, "The mail server did not answer.");
  assert.equal(h.events.length, 0, "nothing was approved");
  assert.equal(h.callsTo("scheduler.cancel").length, 0, "the timers keep running");
  const r = await release(h, p);
  assert.deepEqual(r, { result: { messageId: "msg_2" } });
  hold = findHold(h.db, p.holdId)!;
  assert.equal(hold.state, "approved");
  assert.equal(hold.error, undefined);
});

test("a waiting request for something Vyre no longer does says so in plain words, sends nothing and can be turned down", async () => {
  for (const [cap, words] of [
    ["files.share_external", /no longer makes links to files.*mail.*Say no/],
    ["old.thing", /no longer does this.*Say no/],
  ] as const) {
    const h = harness();
    h.callee(cap, () => {
      throw Object.assign(new Error("There is no such capability."), {
        error: { code: "validation.unknown_capability", message: "There is no such capability.", details: { cap } },
      });
    });
    const p = await park(h, { capName: cap, input: { fileId: "fil_1" } });
    await refused(release(h, p), "validation.precondition_failed", "gone");
    const hold = findHold(h.db, p.holdId)!;
    assert.equal(hold.state, "held");
    assert.match(hold.error ?? "", words);
    await h.call("gate.deny", { holdId: p.holdId, taskId: p.taskId, mode: "drop" }, person(alice));
    assert.notEqual(findHold(h.db, p.holdId)!.state, "held");
  }
});

test("two taps send once", async () => {
  const h = harness();
  h.callee("mail.send", async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { messageId: "msg_3" };
  });
  const p = await park(h);
  const [a, b] = await Promise.allSettled([release(h, p), release(h, p)]);
  const ok = [a, b].filter((x) => x.status === "fulfilled");
  const no = [a, b].filter((x): x is PromiseRejectedResult => x.status === "rejected");
  assert.equal(ok.length, 1);
  assert.equal(no.length, 1);
  assert.equal(codeOf(no[0]!.reason), "validation.precondition_failed");
  assert.equal(reasonOf(no[0]!.reason), "sending");
  assert.equal(sent(h), 1);
});

test("a held act that was changed in storage is not sent", async () => {
  const h = harness();
  h.callee("mail.send", () => ({}));
  const p = await park(h);
  h.sqlite
    .prepare("UPDATE gate_holds SET input = ? WHERE id = ?")
    .run(JSON.stringify({ to: ["someone@else.com"] }), p.holdId);
  await refused(release(h, p), "internal.unexpected");
  assert.equal(sent(h), 0);
});

test("a hold interrupted mid-send comes back to held and can be approved after the check", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_4" }));
  const p = await park(h);
  h.sqlite.prepare("UPDATE gate_holds SET sending_at = ? WHERE id = ?").run(NOW, p.holdId);
  await refused(release(h, p), "validation.precondition_failed", "sending");
  assert.deepEqual(await recover(h.ctxFor(null, svc)), [p.holdId]);
  assert.equal(findHold(h.db, p.holdId)!.possiblySent, true);
  const r = await release(h, p);
  assert.deepEqual(r, { result: { messageId: "msg_4" } });
});

// ---- deny ----

test("sending back a hold keeps the task for the requester; dropping it closes the task", async () => {
  const h = harness();
  const p = await park(h, { runId: "run_1" });
  await refused(
    h.call("gate.deny", { holdId: p.holdId, taskId: "tsk_other", mode: "send_back" }, person(alice)),
    "validation.precondition_failed",
    "task_mismatch",
  );
  const r = await h.call(
    "gate.deny",
    { holdId: p.holdId, taskId: p.taskId, mode: "send_back", note: "Wrong client." },
    person(alice),
  );
  assert.deepEqual(r, { ok: true });
  assert.equal(findHold(h.db, p.holdId)!.state, "denied");
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload]),
    [
      [
        "gate.denied",
        {
          holdId: p.holdId,
          act: "send",
          taskId: p.taskId,
          capName: "mail.send",
          agentId: "agt_bot",
          actingFor: alice.id,
          by: alice.id,
          mode: "send_back",
          note: "Wrong client.",
        },
      ],
    ],
  );
  assert.equal(h.callsTo("tasks.withdraw").length, 0, "tasks.act moves the task on a send-back");
  assert.equal(h.callsTo("scheduler.cancel").length, 2);
  assert.equal(h.callsTo("runs.resume").length, 1, "the waiting turn hears the note");
  await refused(
    h.call("gate.deny", { holdId: p.holdId, taskId: p.taskId, mode: "drop" }, person(alice)),
    "validation.precondition_failed",
    "not_held",
  );

  const q = await park(h, { decisionId: "dec_2" });
  await h.call("gate.deny", { holdId: q.holdId, taskId: q.taskId, mode: "drop" }, person(alice));
  assert.deepEqual(
    h.callsTo("tasks.withdraw").map((c) => c.input),
    [{ taskId: q.taskId, note: "Dropped." }],
  );
  assert.equal(sent(h), 0);
});

test("turning down what an agent was about to do teaches it: memory keeps a lesson as the person, with their note; a memory that fails never holds the denial up", async () => {
  const h = harness();
  const p = await park(h, { runId: "run_1" });
  h.callee("memory.corrections.record", () => {
    throw new Error("memory is down");
  });
  await h.call(
    "gate.deny",
    { holdId: p.holdId, taskId: p.taskId, mode: "send_back", note: "Wrong client." },
    person(alice),
  );
  assert.equal(findHold(h.db, p.holdId)!.state, "denied", "the denial stands");
  const call = h.callsTo("memory.corrections.record")[0]!;
  assert.deepEqual(
    [call.input.agentId, call.input.how, call.input.note, call.input.ref],
    ["agt_bot", "refuse", "Wrong client.", p.holdId],
  );
  assert.equal(typeof call.input.was, "string");
  // a hold a system closes is nobody's correction
  const q = await park(h, { decisionId: "dec_2" });
  const before = h.callsTo("memory.corrections.record").length;
  await h.call("gate.deny", { holdId: q.holdId, taskId: q.taskId, mode: "drop" }, svc as never);
  assert.equal(h.callsTo("memory.corrections.record").length, before);
});

test("a Deny without a word is a no for this time: memory is told nothing, whichever way it was closed", async () => {
  const h = harness();
  for (const [i, mode] of (["drop", "send_back"] as const).entries()) {
    const p = await park(h, { decisionId: `dec_${i + 1}` });
    await h.call("gate.deny", { holdId: p.holdId, taskId: p.taskId, mode, ...(i ? { note: "  " } : {}) }, person(alice));
    assert.equal(findHold(h.db, p.holdId)!.state, "denied");
  }
  assert.equal(h.callsTo("memory.corrections.record").length, 0);
});

test("a question closed because the yes could not work teaches the agent nothing: nobody turned it down", async () => {
  const h = harness();
  h.callee("mail.send", () => {
    throw Object.assign(new Error("no right"), { error: { code: "permission.no_grant", message: "You can not do this." } });
  });
  h.callee("gate.deny", (i) => h.call("gate.deny", i, { ...person(alice), callerCap: "gate.release" }));
  const p = await park(h);
  await assert.rejects(() => release(h, p));
  assert.notEqual(findHold(h.db, p.holdId)!.state, "held", "closed");
  assert.equal(h.callsTo("memory.corrections.record").length, 0);
});

test("a share refused for what was asked closes the question; the same answer to another act keeps it open", async () => {
  for (const [cap, closed] of [["access.share", true], ["mail.send", false]] as const) {
    const h = harness();
    h.callee(cap, () => {
      throw Object.assign(new Error("no"), { error: { code: "validation.bad_input", message: "That can not be shared" } });
    });
    h.callee("gate.deny", (i) => h.call("gate.deny", i, { ...person(alice), callerCap: "gate.release" }));
    const p = await park(h, { capName: cap });
    await assert.rejects(
      () => release(h, p),
      (e: { error?: { message?: string } }) => (closed ? /That can not be shared\. This question is closed\./.test(e.error?.message ?? "") : true),
    );
    assert.equal(findHold(h.db, p.holdId)!.state !== "held", closed, cap);
  }
});

const signedOut = (reason?: string) => () => {
  throw Object.assign(new Error("signed out"), { error: { code: "auth.unauthenticated", message: reason === "vault_locked" ? "Sign in to open your Vault." : "You are signed out.", ...(reason ? { details: { reason } } : {}) } });
};

test("Allow on a question whose asker the Space no longer has never says the person is signed out: it says what is true, and closes", async () => {
  for (const answer of [
    () => ({ principal: { status: "removed" } }),
    () => {
      throw Object.assign(new Error("no such principal"), { error: { code: "validation.not_found" } });
    },
  ]) {
    const h = harness({ authorize: (_w, a) => a.level === "manage" });
    h.callee("mail.send", signedOut());
    h.callee("gate.deny", (i) => h.call("gate.deny", i, { ...person(alice), callerCap: "gate.release" }));
    const p = await park(h);
    h.callee("access.principals.get", answer);
    await assert.rejects(
      () => release(h, p),
      (e: { error?: { message?: string } }) => {
        assert.match(e.error?.message ?? "", /Whoever asked for this is no longer in the Space, so nothing was done\./);
        assert.match(e.error?.message ?? "", /This question is closed\./);
        assert.doesNotMatch(e.error?.message ?? "", /signed out/);
        return true;
      },
    );
    assert.notEqual(findHold(h.db, p.holdId)!.state, "held");
  }
});

test("Allow refused while the asker is still here (a locked Vault) keeps the question open and shows the refusal's own words", async () => {
  const h = harness({ authorize: (_w, a) => a.level === "manage" });
  h.callee("mail.send", signedOut("vault_locked"));
  h.callee("access.principals.get", () => ({ principal: { status: "active" } }));
  const p = await park(h);
  await assert.rejects(
    () => release(h, p),
    (e: { error?: { message?: string } }) => {
      assert.match(e.error?.message ?? "", /Sign in to open your Vault\./);
      assert.doesNotMatch(e.error?.message ?? "", /no longer in the Space|This question is closed/);
      return true;
    },
  );
  assert.equal(findHold(h.db, p.holdId)!.state, "held");
});

// ---- timeouts: golden 7 ----

async function fireDue(h: Harness, fired: Set<string>, trace: string[]): Promise<void> {
  const canceled = new Set(h.callsTo("scheduler.cancel").map((c) => c.input.scheduleId as string));
  for (const s of [...h.schedules]) {
    if (fired.has(s.id) || canceled.has(s.id) || (s.at as number) > h.now()) continue;
    fired.add(s.id);
    if (s.cap === "gate.expire") {
      const r = await h.call("gate.expire", s.input, svc);
      trace.push(`${hours(h)}: timer ${s.id} gate.expire -> ${JSON.stringify(r)}`);
    } else {
      await h.ctxFor(null, svc).call!(s.cap, s.input);
      trace.push(`${hours(h)}: timer ${s.id} ${s.cap} ${s.input.kind ?? ""}`.trim());
    }
  }
}
let t0 = NOW;
const hours = (h: Harness): string => `t+${Math.round((h.now() - t0) / HOUR)}h`;

test("golden 7: a hold waits, one backstop email at 4 hours, escalation at the timeout, drop at the second timeout", async (t: TestContext) => {
  const h = harness();
  t0 = h.now();
  h.callee("notifications.send", () => ({ outcome: "interrupt" }));
  h.callee("mail.send", () => ({ messageId: "never" }));
  const trace: string[] = [];
  const fired = new Set<string>();
  const p = await park(h, { runId: "run_1" });
  trace.push(
    `${hours(h)}: agent send held -> <hold>, task <task>, approver usr_alice, timers ${h.schedules.map((s) => `${s.cap}@${Math.round(((s.at as number) - t0) / HOUR)}h`).join(", ")}`,
  );
  assert.deepEqual(
    h.schedules.map((s) => [s.cap, Math.round(((s.at as number) - t0) / HOUR)]),
    [
      ["gate.expire", 24],
      ["notifications.send", 4],
    ],
  );

  h.advance(3 * HOUR);
  await fireDue(h, fired, trace);
  assert.equal(h.callsTo("notifications.send").length, 0, "nothing at 3 hours");
  trace.push(`${hours(h)}: no timer is due`);

  h.advance(1 * HOUR);
  await fireDue(h, fired, trace);
  const mails = h.callsTo("notifications.send");
  assert.equal(mails.length, 1, "one email at 4 hours");
  assert.deepEqual(mails[0]!.input, {
    to: alice.id,
    kind: "approval.backstop",
    subject: { type: "task", id: p.taskId },
    title: "Send a message via mail.send to 1 recipient",
    collapseKey: `approval.backstop:${p.taskId}`,
  });
  await fireDue(h, fired, trace);
  assert.equal(h.callsTo("notifications.send").length, 1, "and only one");
  trace.push(`${hours(h)}: the email went out once, a second look finds nothing new`);

  await refused(h.call("gate.expire", { holdId: p.holdId }, svc), "validation.precondition_failed", "not_due");

  h.advance(20 * HOUR);
  await fireDue(h, fired, trace);
  let hold = findHold(h.db, p.holdId)!;
  assert.equal(hold.state, "held", "escalated, not dropped");
  assert.deepEqual(hold.approver, { kind: "person", id: "usr_delegate" });
  assert.equal(hold.expiresAt, t0 + 48 * HOUR);
  assert.deepEqual(h.callsTo("tasks.escalate")[0]!.input, { taskId: p.taskId, reason: "timeout" });
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload.outcome, e.payload.escalatedTo]),
    [["gate.expired", "escalated", "usr_delegate"]],
  );
  assert.equal(h.schedules.at(-1)!.cap, "gate.expire");
  assert.equal(h.schedules.at(-1)!.at, t0 + 48 * HOUR, "a second timeout is set");
  trace.push(`${hours(h)}: hold still held, approver usr_delegate, second timeout at t+48h`);

  h.advance(24 * HOUR);
  await fireDue(h, fired, trace);
  hold = findHold(h.db, p.holdId)!;
  assert.equal(hold.state, "expired");
  assert.match(String(h.callsTo("tasks.withdraw")[0]!.input.note), /Timed out/);
  assert.deepEqual(
    h.events.map((e) => [e.name, e.payload.outcome]),
    [["gate.expired", "dropped"]],
  );
  assert.equal(h.callsTo("runs.resume").length, 1);
  trace.push(`${hours(h)}: hold expired, task withdrawn, the act was never sent`);

  await refused(release(h, p), "validation.precondition_failed", "not_held");
  assert.equal(sent(h), 0, "an expired hold is never sent");
  trace.push(`${hours(h)}: approving now is refused (not_held), nothing sent`);
  // the trace is the proof of golden 7: it must equal the recorded one
  assert.equal(
    `${trace.join("\n")}\n`,
    readFileSync(new URL("../fixtures/golden7.trace.txt", import.meta.url), "utf8"),
  );
  t.diagnostic(`golden 7 trace\n${trace.join("\n")}`);
});

test("escalating to the role above instead of a delegate", async () => {
  const h = harness();
  await h.call(
    "gate.rules.set",
    { act: "send", scope: "space", mode: "hold", escalateTo: "role" },
    { id: "usr_owner" },
  );
  const p = await park(h);
  h.advance(24 * HOUR);
  const r = await h.call("gate.expire", { holdId: p.holdId }, svc);
  assert.deepEqual(r, { outcome: "escalated", escalatedTo: "rol_admin" });
  assert.deepEqual(h.callsTo("tasks.assign")[0]!.input, {
    taskId: p.taskId,
    slot: "approver",
    to: { kind: "role", id: "rol_admin" },
  });
  assert.equal(h.callsTo("tasks.escalate").length, 0);
  // admins who already had it pass it to the owner
  await h.call(
    "gate.rules.set",
    { act: "site_promote", scope: "space", mode: "hold", escalateTo: "role" },
    { id: "usr_owner" },
  );
  const q = await park(h, { decisionId: "dec_2", act: "site_promote", capName: "sites.promote" });
  h.advance(24 * HOUR);
  assert.deepEqual(await h.call("gate.expire", { holdId: q.holdId }, svc), {
    outcome: "escalated",
    escalatedTo: "rol_owner",
  });
});

test("when nobody can take it, the timeout drops the act instead of sending it", async () => {
  const h = harness();
  h.callee("tasks.escalate", () => {
    throw Object.assign(new Error("nobody"), { error: { code: "validation.precondition_failed" } });
  });
  const p = await park(h);
  h.advance(24 * HOUR);
  assert.deepEqual(await h.call("gate.expire", { holdId: p.holdId }, svc), { outcome: "dropped" });
  assert.equal(findHold(h.db, p.holdId)!.state, "expired");
  assert.equal(sent(h), 0);
});

test("a rule that drops on timeout never escalates", async () => {
  const h = harness();
  await h.call(
    "gate.rules.set",
    { act: "send", scope: "space", mode: "hold", onTimeout: "drop", afterHours: 2 },
    { id: "usr_owner" },
  );
  const p = await park(h);
  assert.equal(findHold(h.db, p.holdId)!.expiresAt, NOW + 2 * HOUR);
  h.advance(2 * HOUR);
  assert.deepEqual(await h.call("gate.expire", { holdId: p.holdId }, svc), { outcome: "dropped" });
  assert.equal(h.callsTo("tasks.escalate").length, 0);
});

test("a decided hold cannot be expired", async () => {
  const h = harness();
  h.callee("mail.send", () => ({}));
  const p = await park(h);
  await release(h, p);
  h.advance(30 * HOUR);
  await refused(h.call("gate.expire", { holdId: p.holdId }, svc), "validation.precondition_failed", "not_held");
});

test("the sweep applies the timeouts a scheduler missed, oldest first, and only once", async () => {
  const h = harness({ noScheduler: true });
  const a = await park(h, { decisionId: "dec_a" });
  h.advance(10 * HOUR);
  const b = await park(h, { decisionId: "dec_b" });
  const ctx = () => h.ctxFor(null, svc);
  h.advance(15 * HOUR); // 25 h after a, 15 h after b
  assert.deepEqual(await sweep(ctx()), [{ holdId: a.holdId, outcome: "escalated" }]);
  assert.deepEqual(await sweep(ctx()), [], "nothing else is due");
  h.advance(10 * HOUR); // 35 h after a, 25 h after b
  assert.deepEqual(await sweep(ctx()), [{ holdId: b.holdId, outcome: "escalated" }]);
  h.advance(15 * HOUR); // 50 h after a: its second timeout (49 h)
  assert.deepEqual(await sweep(ctx()), [{ holdId: a.holdId, outcome: "dropped" }]);
  h.advance(10 * HOUR);
  assert.deepEqual(await sweep(ctx()), [{ holdId: b.holdId, outcome: "dropped" }]);
  assert.equal(sent(h), 0);
});

// ---- ordinary human sends skip the Gate ----

test("ordinary human sends skip the Gate; the acts that always ask do not", async () => {
  const h = harness();
  const rule = (principal: unknown, act: string) => h.call("gate.effective_rule", { principal, act }, { id: alice.id });
  for (const act of ["send", "post", "pay", "delete", "signature_send", "spend_raise"])
    assert.equal((await rule(alice, act)).hold, false, `${act} by a person`);
  for (const act of ["push_protected", "secret_export", "site_promote"])
    assert.equal((await rule(alice, act)).hold, true, `${act} by a person`);
  assert.equal((await rule(bot, "send")).hold, true, "the same send by an agent waits");
  // a Space that lets agent sends through changes nothing for people, and the owner's floor still catches them
  await h.call("gate.rules.set", { act: "send", scope: "space", mode: "allow" }, { id: "usr_owner" });
  assert.equal((await rule(bot, "send")).hold, false);
  await h.call("gate.rules.set", { act: "send", scope: "floor", mode: "hold" }, { id: "usr_owner" });
  assert.equal((await rule(bot, "send")).hold, true);
  assert.equal((await rule(alice, "send")).hold, false, "but never a person's own send");
});
// ok
// ok2

// ---- the answer of an approved call, for a chat turn ----

test("a chat turn's hold keeps the call's answer for the engine only: not in holds.get or list, taken once and cleared, never for vault calls, and not past the hold's expiry", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_1", body: "private text" }));
  const p = await park(h, { threadId: "thr_1" });
  await release(h, p);
  // an approver or the requester reads the hold and never sees the answer
  for (const who of [person(alice), as(bot)]) {
    const got = (await h.call("gate.holds.get", { holdId: p.holdId }, who).catch(() => null)) as {
      hold: Record<string, unknown>;
    } | null;
    if (got) assert.equal("result" in got.hold, false);
  }
  assert.ok(!JSON.stringify(await h.call("gate.holds.list", {}, person(alice))).includes("private text"));
  // only the server takes it, and a person cannot
  await refused(
    h.call("gate.result.take", { holdId: p.holdId }, person(alice)),
    "permission.role_lacks_permission",
    "system_only",
  );
  assert.deepEqual(await h.call("gate.result.take", { holdId: p.holdId }, svc), {
    found: true,
    result: { messageId: "msg_1", body: "private text" },
  });
  assert.deepEqual(
    await h.call("gate.result.take", { holdId: p.holdId }, svc),
    { found: false },
    "cleared once handed over",
  );
  assert.equal(h.db.all("SELECT result FROM gate_holds WHERE id = ?", p.holdId)[0]!["result"], null);
  // a hold with no thread keeps nothing
  const run = await park(h, { runId: "run_2", decisionId: "dec_2" });
  await release(h, run, { decision: "dec_2" });
  assert.deepEqual(await h.call("gate.result.take", { holdId: run.holdId }, svc), { found: false });
  // a vault call is never kept
  h.callee("vault.item.get", () => ({ value: "s3cret" }));
  const v = await park(h, { capName: "vault.item.get", threadId: "thr_1", decisionId: "dec_3" });
  await release(h, v, { decision: "dec_3" });
  assert.deepEqual(await h.call("gate.result.take", { holdId: v.holdId }, svc), { found: false });
  // past the expiry the answer is dropped, not handed over
  h.callee("mail.send", () => ({ late: true }));
  const late = await park(h, { threadId: "thr_1", decisionId: "dec_4" });
  await release(h, late, { decision: "dec_4" });
  h.advance(30 * HOUR);
  assert.deepEqual(await h.call("gate.result.take", { holdId: late.holdId }, svc), { found: false });
});

test("the note of an answer never carries the chat it came from: approved, denied or run out. Only the server can ask the Gate for it, to wake the agent there", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_1" }));
  const said: typeof h.events = [];
  const yes = await park(h, { threadId: "thr_private" });
  said.push(...h.events);
  await release(h, yes);
  said.push(...h.events);
  const no = await park(h, { threadId: "thr_private", decisionId: "dec_no" });
  await h.call("gate.deny", { holdId: no.holdId, taskId: no.taskId, mode: "send_back" }, person(alice));
  said.push(...h.events);
  const out = await park(h, { threadId: "thr_private", decisionId: "dec_out" });
  h.advance(30 * HOUR);
  await h.call("gate.expire", { holdId: out.holdId }, svc);
  said.push(...h.events);
  for (const name of ["gate.approved", "gate.denied", "gate.expired"]) assert.ok(said.some((e) => e.name === name), name);
  assert.ok(!JSON.stringify(said).includes("thr_private"), "no note names the private chat");
  assert.deepEqual(await h.call("gate.holds.chat", { holdId: yes.holdId }, svc), { threadId: "thr_private" });
  for (const who of [person(alice), as(bot)])
    await refused(h.call("gate.holds.chat", { holdId: yes.holdId }, who), "permission.role_lacks_permission", "system_only");
});

// ---- who decides follows the task ----

import { consumers } from "../impl.ts";
const movedEvent = (name: string, payload: Record<string, unknown>) => ({ name, payload });

test("the hold's approver follows its task: assigned, delegated and escalated moves are written down, the old approver is refused and the new one decides", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_1" }));
  h.callee("identity.whoami", () => ({ roles: [], groups: [] }));
  h.callee("access.check", (input) => {
    const i = input as { principal: { id: string }; action: Record<string, unknown> };
    // as the real one: a permission is a word or is left out, anything else is refused
    if ("perm" in i.action && typeof i.action["perm"] !== "string") throw new Error("/action/perm: expected string");
    return { decision: { effect: i.principal.id === "usr_admin" ? "allow" : "deny" } };
  });
  const p = await park(h);
  const sync = (name: string, payload: Record<string, unknown>) =>
    consumers["gate.approver_sync"].run(
      h.ctxFor(null, { id: "svc_host", kind: "service" as const }),
      movedEvent(name, { taskId: p.taskId, ...payload }),
    );
  assert.deepEqual(findHold(h.db, p.holdId)!.approver, { kind: "person", id: alice.id });
  // not the approver slot, or the same person: nothing moves
  assert.deepEqual(
    await sync("task.assigned", { slot: "reviewer", to: { kind: "person", id: bob.id }, from: null }),
    [],
  );
  assert.deepEqual(
    await sync("task.assigned", { slot: "approver", to: { kind: "person", id: alice.id }, from: null }),
    [],
  );
  // alice hands it to bob
  assert.deepEqual(
    await sync("task.delegated", {
      from: alice.id,
      to: { kind: "person", id: bob.id },
      passedTo: { kind: "person", id: bob.id },
    }),
    [p.holdId],
  );
  assert.deepEqual(findHold(h.db, p.holdId)!.approver, { kind: "person", id: bob.id });
  const moved = h.events.filter((e) => e.name === "gate.approver_moved");
  assert.deepEqual(
    moved.map((e) => e.payload),
    [
      {
        holdId: p.holdId,
        act: "send",
        taskId: p.taskId,
        from: { kind: "person", id: alice.id },
        to: { kind: "person", id: bob.id },
        by: alice.id,
        how: "delegated",
      },
    ],
  );
  await refused(release(h, p, { by: alice.id }), "validation.precondition_failed", "not_the_approver"); // her old token
  assert.equal(sent(h), 0);
  // an admin moves it to a role, audited with who; a member of the role may release, a person outside it may not
  await sync("task.assigned", {
    slot: "approver",
    to: { kind: "role", id: "rol_finance" },
    from: { kind: "person", id: bob.id },
    by: "usr_admin",
  });
  assert.equal(h.events.filter((e) => e.name === "gate.approver_moved").at(-1)!.payload["by"], "usr_admin");
  await refused(release(h, p, { by: bob.id }, person(bob)), "validation.precondition_failed", "not_the_approver");
  h.callee("identity.whoami", () => ({ roles: ["rol_finance"], groups: [] }));
  await release(h, p, { by: bob.id }, person(bob));
  assert.equal(findHold(h.db, p.holdId)!.state, "approved");
  assert.equal(sent(h), 1);
});

// ---- who may release and who may move it ----

test("a member who can only use the task cannot release a role-held hold; Manage on the task can", async () => {
  const use = harness({ authorize: (_w, a) => a.level === "use" || a.level === "edit" });
  use.callee("sites.promote", () => ({ promoted: true }));
  use.callee("sites.get", () => ({ site: { name: "Shop" } }));
  use.callee("identity.whoami", () => ({ roles: ["rol_member"], groups: [] }));
  const p = await park(
    use,
    {
      capName: "sites.promote",
      act: "site_promote",
      principal: alice,
      actingFor: undefined,
      input: { siteId: "sit_1" },
    },
    as(alice),
  );
  assert.deepEqual(findHold(use.db, p.holdId)!.approver, { kind: "role", id: "rol_admin" });
  await refused(release(use, p, { by: bob.id }, person(bob)), "validation.precondition_failed", "not_the_approver");
  assert.equal(findHold(use.db, p.holdId)!.state, "held");
  const manage = harness({ authorize: (_w, a) => a.level === "manage" });
  manage.callee("sites.promote", () => ({ promoted: true }));
  manage.callee("sites.get", () => ({ site: { name: "Shop" } }));
  manage.callee("identity.whoami", () => ({ roles: ["rol_member"], groups: [] }));
  const q = await park(
    manage,
    {
      capName: "sites.promote",
      act: "site_promote",
      principal: alice,
      actingFor: undefined,
      input: { siteId: "sit_1" },
    },
    as(alice),
  );
  await release(manage, q, { by: bob.id }, person(bob));
  assert.equal(findHold(manage.db, q.holdId)!.state, "approved");
});

test("a task slot moved by someone who cannot decide the hold is not followed, and moving it onto yourself is refused", async () => {
  const h = harness();
  h.callee("sites.promote", () => ({ promoted: true }));
  h.callee("sites.get", () => ({ site: { name: "Shop" } }));
  h.callee("identity.whoami", () => ({ roles: ["rol_member"], groups: [] }));
  h.callee("access.roles.get", () => ({ holders: [{ kind: "person", id: alice.id }] }));
  h.callee("access.check", () => ({ decision: { effect: "deny" } }));
  const p = await park(
    h,
    {
      capName: "sites.promote",
      act: "site_promote",
      principal: alice,
      actingFor: undefined,
      input: { siteId: "sit_1" },
    },
    as(alice),
  );
  const sync = (name: string, payload: Record<string, unknown>) =>
    consumers["gate.approver_sync"].run(h.ctxFor(null, { id: "svc_host", kind: "service" as const }), {
      name,
      payload: { taskId: p.taskId, ...payload },
    });
  assert.deepEqual(
    await sync("task.assigned", { slot: "approver", to: { kind: "person", id: bob.id }, from: null, by: bob.id }),
    [],
  );
  assert.deepEqual(findHold(h.db, p.holdId)!.approver, { kind: "role", id: "rol_admin" });
  assert.equal(h.events.filter((e) => e.name === "gate.approver_moved").length, 0);
  await refused(release(h, p, { by: bob.id }, person(bob)), "validation.precondition_failed", "not_the_approver");
  // a member of the role may hand it on; so may the timeout sweep
  assert.deepEqual(
    await sync("task.assigned", { slot: "approver", to: { kind: "person", id: bob.id }, from: null, by: alice.id }),
    [p.holdId],
  );
  assert.deepEqual(findHold(h.db, p.holdId)!.approver, { kind: "person", id: bob.id });
});

// ---- an approval pressed the instant the task appears (finding F73) ----

test("an approval pressed while the hold is still being linked to its task waits for it, and is not refused as another task's hold", async () => {
  const h = harness();
  h.callee("mail.send", () => ({ messageId: "msg_1" }));
  let early: Promise<{ ok?: unknown; err?: unknown }> | undefined;
  // the task exists and its approver can see it; the hold has not learned the task's id yet. This is the moment the person presses Allow.
  h.callee("tasks.working_notes.set", () => {
    if (!early) {
      const holdId = (h.db.all("SELECT id FROM gate_holds") as { id: string }[])[0]!.id;
      early = release(h, { holdId, taskId: "tsk_g1" }).then(
        (ok) => ({ ok }),
        (err: unknown) => ({ err }),
      );
    }
    return { task: {} };
  });
  const p = await park(h);
  assert.equal(p.taskId, "tsk_g1");
  const got = await early!;
  assert.equal(got.err, undefined, got.err ? `${reasonOf(got.err)}: ${(got.err as Error).message}` : "");
  assert.deepEqual(got.ok, { result: { messageId: "msg_1" } });
  assert.equal(sent(h), 1, "sent once");
  assert.equal(findHold(h.db, p.holdId)!.state, "approved");
});

test("a deny pressed in the same moment waits the same way", async () => {
  const h = harness();
  let early: Promise<{ ok?: unknown; err?: unknown }> | undefined;
  h.callee("tasks.working_notes.set", () => {
    if (!early) {
      const holdId = (h.db.all("SELECT id FROM gate_holds") as { id: string }[])[0]!.id;
      early = h.call("gate.deny", { holdId, taskId: "tsk_g1", mode: "drop", note: "No." }, person(alice)).then(
        (ok: unknown) => ({ ok }),
        (err: unknown) => ({ err }),
      );
    }
    return { task: {} };
  });
  const p = await park(h);
  const got = await early!;
  assert.equal(got.err, undefined, got.err ? `${reasonOf(got.err)}: ${(got.err as Error).message}` : "");
  assert.notEqual(findHold(h.db, p.holdId)!.state, "held");
});

test("a hold that never finishes linking says it is still being set up, and a task that is not the hold's is still refused", async () => {
  const h = harness();
  const p = await park(h);
  await refused(
    release(h, { holdId: p.holdId, taskId: "tsk_other" }),
    "validation.precondition_failed",
    "task_mismatch",
  );
  h.db.run("UPDATE gate_holds SET task_id = '' WHERE id = ?", p.holdId);
  await refused(release(h, p), "internal.unavailable", "setting_up");
  assert.equal(findHold(h.db, p.holdId)!.state, "held", "nothing was released");
});

test("a yes on a held step that names no receiver counts that once: the next run asks again", async () => {
  const h = harness();
  h.callee("connectors.run", () => ({ ok: true }));
  h.callee("connections.get", () => ({ connection: { id: "con_slack", title: "Slack" } })); // read again at Allow
  const step = { automationId: "aut_0123456789abcdef0123456789abcdef", nodeId: "tell", defHash: "h1" };
  const input = { connectionId: "con_slack", action: "post", input: { user: "U0123", text: "Hi" } };
  const p = await park(h, { capName: "connectors.run", input, step });
  const card = h.callsTo("tasks.create")[0]!.input as { blocks: { data: { note?: string; noteSigners?: string[] } }[] };
  assert.equal(card.blocks[0]!.data.note, `This step has a field Vyre doesn't know, "user", so it asks every time.\nVyre can not see whether this changes while you decide\nAccount: Slack`);
  assert.deepEqual(card.blocks[0]!.data.noteSigners, ["user: U0123"], "whom it goes to this time");
  await release(h, p);
  const again = await h.call(
    "gate.grants.take",
    { act: "send", targets: [], step },
    { id: alice.id, kind: "person", origin: "gate", depth: 0 } as never,
  );
  assert.equal(again.granted, false);
  assert.deepEqual(h.db.all("SELECT target FROM gate_grants WHERE subject_id = ?", step.automationId), []);
});

test("a held step with nobody to send to says so on its card", async () => {
  const h = harness();
  h.callee("connectors.run", () => ({ ok: true }));
  h.callee("connections.get", () => ({ connection: { id: "con_slack", title: "Slack" } })); // read again at Allow
  const step = { automationId: "aut_0123456789abcdef0123456789abcdef", nodeId: "tell", defHash: "h1" };
  await park(h, { capName: "connectors.run", input: { connectionId: "con_slack", action: "post", input: { text: "Hi" } }, step });
  const card = h.callsTo("tasks.create")[0]!.input as { blocks: { data: { note?: string } }[] };
  assert.equal(card.blocks[0]!.data.note, "This step doesn't name who gets it, so it asks every time.\nVyre can not see whether this changes while you decide\nAccount: Slack");
});

test("a star in the receiver of a held step is no name: the yes counts once, and never covers another receiver", async () => {
  const step = { automationId: "aut_0123456789abcdef0123456789abcdef", nodeId: "tell", defHash: "h1" };
  for (const channel of ["*", "https://*/hook"]) {
    const h = harness();
    h.callee("connectors.run", () => ({ ok: true }));
    h.callee("connections.get", () => ({ connection: { id: "con_slack", title: "Slack" } }));
    const field = channel === "*" ? { channel } : { url: channel };
    const p = await park(h, { capName: "connectors.run", input: { connectionId: "con_slack", action: "post", input: { ...field, text: "Hi" } }, step });
    await release(h, p);
    const other = await h.call(
      "gate.grants.take",
      { act: "send", targets: ["c-eve"], step },
      { id: alice.id, kind: "person", origin: "gate", depth: 0 } as never,
    );
    assert.equal(other.granted, false, `${channel}: another receiver asks again`);
    assert.deepEqual(h.db.all("SELECT target FROM gate_grants WHERE subject_id = ?", step.automationId), []);
  }
});

test("a yes on a held step with a second receiver Vyre does not know counts that once, and the card names the field", async () => {
  const step = { automationId: "aut_0123456789abcdef0123456789abcdef", nodeId: "tell", defHash: "h1" };
  for (const [more, path] of [
    [{ user: "U9" }, "user"],
    [{ message: { bcc: ["eve@fox.test"] } }, "message.bcc"],
    [{ to: "sam@acme.test eve@fox.test" }, "to"],
  ] as const) {
    const h = harness();
    h.callee("connectors.run", () => ({ ok: true }));
    h.callee("connections.get", () => ({ connection: { id: "con_slack", title: "Slack" } })); // read again at Allow
    const input = { connectionId: "con_slack", action: "post", input: { channel: "general", text: "Hi", ...more } };
    const p = await park(h, { capName: "connectors.run", input, step });
    assert.ok(JSON.stringify([...(h as unknown as { calls: unknown[] }).calls]).includes(`${path}: `), `${path}: the card names it`);
    await release(h, p);
    assert.deepEqual(h.db.all("SELECT target FROM gate_grants WHERE subject_id = ?", step.automationId), [], path);
  }
});

test("a yes on a held step whose receiver the run filled in counts that once", async () => {
  const h = harness();
  h.callee("connectors.run", () => ({ ok: true }));
  h.callee("connections.get", () => ({ connection: { id: "con_slack", title: "Slack" } })); // read again at Allow
  const step = { automationId: "aut_0123456789abcdef0123456789abcdef", nodeId: "tell", defHash: "h1", filled: true };
  const p = await park(h, { capName: "connectors.run", input: { connectionId: "con_slack", action: "post", input: { channel: "general", text: "Hi" } }, step });
  await release(h, p);
  assert.deepEqual(h.db.all("SELECT target FROM gate_grants WHERE subject_id = ?", step.automationId), []);
});

test("the card of a filled send shows every receiver the run hands over, and says how many it leaves out", async () => {
  const { unnamedReceiver } = await import("../unnamed.ts");
  const card = (given: unknown): string[] => unnamedReceiver({ hosts: ["api.acme.test"], handed: { given } }, "automations.code_reach", true)!.noteSigners;
  assert.deepEqual(card({ to: ["+661", "+662"] }), ["to: +661", "to: +662"]);
  assert.deepEqual(card({ people: [{ phone: "+661" }] }), ["people.phone: +661"]);
  assert.deepEqual(card({ text: "+661" }), ["text: +661"]);
  assert.deepEqual(card("+661"), ["given: +661"]);
  assert.deepEqual(card({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, to: "+661" }), ["a: 1", "b: 2", "c: 3", "d: 4", "e: 5", "and 2 more"]);
  assert.deepEqual(card({ body: "Hi", to: "+661" }), ["to: +661", "body: Hi"]);
  assert.ok(card({ url: `https://api.acme.test/send?pad=${"x".repeat(400)}&to=+661` })[0]!.endsWith("&to=+661"), "the end of a long link is shown");
});

test("editing a held send the run filled in keeps the line that says why it asks", async (t) => {
  bindPayloadHash(() => "ph_2");
  t.after(() => bindPayloadHash(null));
  const h = harness();
  h.callee("tasks.held_revise", () => ({ ok: true }));
  const step = { automationId: "aut_0123456789abcdef0123456789abcdef", nodeId: "tell", defHash: "h1", filled: true };
  const p = await park(h, { step });
  const before = h.callsTo("tasks.create")[0]!.input as { blocks: { data: { note?: string } }[] };
  await h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Changed words" }, person(alice));
  const after = h.callsTo("tasks.held_revise")[0]!.input as { blocks: { data: { note?: string } }[] };
  assert.ok(before.blocks[0]!.data.note, "the first card says why");
  assert.equal(after.blocks[0]!.data.note, before.blocks[0]!.data.note);
});
