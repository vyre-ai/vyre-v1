// tasks.act, tasks.delegate, tasks.escalate and stuck-task detection (ARCH 4.6 and 4.7, spec 2.8 and 2.14).
// Acting in Needs you acts at the source: approving a held act mints an approval token and releases the hold, a run is resumed, a chat hears the events.
// The approval token is sealed (ctx.seal) with its claims, so it is bound to this task, this hold, this payload hash, this person and this device, and lives 10 minutes.
// CONTRACT NOTE for module gate (P-L6_02): a held act is a task of kind approve whose source is { kind: 'gate', id: <holdId> }. After tasks.create the Gate writes
// two reserved working notes, decision_id and payload_hash (tasks.working_notes.set, once each); the claims below carry them. gate.release unseals the token
// with ctx.seal.unseal, checks the claims (task, hold, decision, hash, device) and expiry, and only then re-invokes the parked capability.
import { namesFor } from "./card-names.ts";
import { byId } from "./person-named.ts";
import { refuseHandover } from "./read-words.ts";
import { shownDigest } from "../shown.ts";
import { isShared, withoutAway } from "../own-away.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { valueWithoutKeys } from "../../../host/src/ctx/pasted-vault.ts";
import {
  NOT_ARCHIVED,
  actionableByMe,
  actionableSlot,
  allTasks,
  clean,
  emitTask,
  getTask,
  isOpen,
  isRequest,
  openIndex,
  out,
  raise,
  readPolicy,
  sameAssignee,
  touchAndTell,
  visibleTo,
  whoIs,
  whoOn,
} from "../projections.ts";
import type { Assignee, Task, TasksCtx } from "../projections.ts";
import {
  ANSWERED_BY,
  KIND_ACTIONS,
  afterReview,
  checkMaker,
  checkMove,
  commitMove,
  guardBudgetCard,
  guardGateSlots,
  guardPersonOnly,
  keptFrom,
  putAway,
  submitTarget,
  checkOutside,
  mayStartWaiting,
} from "./state.ts";
import { keepsPerson } from "./own-work.ts";
import { denyPromotion, promotionOf } from "../request-words.ts";
import type { Policy } from "../projections.ts";
import { withKeysKept } from "./typed.ts";
import { syncThread } from "./thread.ts";
import { markResumed } from "./resume.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Keys each kind of task accepts in tasks.act. delegate, snooze and take have their own capabilities. */
export const ACT_KEYS: Record<Task["kind"], readonly string[]> = {
  work: ["start", "submit", "complete", "approve", "send_back", "reject", "cancel", "reopen"],
  approve: ["approve", "reject"],
  review: ["approve", "send_back"],
  answer: ["answer", "dismiss"],
  unblock: ["resolved", "cannot"],
  signature: ["cancel", "reopen"],
};
/** What a stale press hears: someone decided already. The words are the contract the cards read. */
export const ALREADY_DECIDED = "Already decided.";
/** Working notes of a request a chat asked: the block it stands for, and the plan when it is one. */
export const CHAT_BLOCK = "chat.block";
export const CHAT_PLAN = "chat.plan";
const OWN_CAPABILITY: Record<string, string> = {
  delegate: "tasks.delegate",
  snooze: "tasks.snooze",
  take: "tasks.take",
};
export const TOKEN_MINUTES = 10;

/** Where an action leads, given the task as it is now; null when it does not apply in this state. */
export function targetFor(t: Task, key: string): Task["state"] | null {
  switch (key) {
    case "start":
      return t.state === "todo" ? "doing" : null;
    case "submit":
    case "complete":
    case "answer":
    case "resolved":
      return t.state === "todo" || t.state === "doing" ? submitTarget(t) : null;
    case "approve":
      return t.state === "awaiting_approval" ? "done" : t.state === "in_review" ? afterReview(t) : null;
    case "reject":
      return t.state === "awaiting_approval" ? "doing" : null;
    case "send_back":
      return t.state === "in_review" ? "doing" : null;
    case "dismiss":
    case "cannot":
    case "cancel":
      return "canceled";
    case "reopen":
      return isOpen(t.state) ? null : "todo";
    default:
      return null;
  }
}

// ---- approval token ----

export interface ApprovalClaims {
  v: 1;
  task: string;
  hold: string | null;
  decision: string | null;
  hash: string | null;
  by: string;
  forPerson: string | null;
  device: string | null;
  exp: number;
}

const b64url = (s: string): string => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const unb64url = (s: string): string =>
  atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));

/**
 * A held act's task gets its decision and payload hash a moment after it is made, and it is visible to its approver before that. An approval pressed in that moment would be
 * minted without them and refused (finding F73, 15 Nov 2026). Wait for the two, briefly; the token is then minted from what the Gate wrote.
 */
async function heldTaskReady(ctx: TasksCtx, t: Task): Promise<Task> {
  let now = t;
  for (let i = 0; (now.decisionId === undefined || now.payloadHash === undefined) && i < 40; i++) {
    await new Promise((r) => setTimeout(r, 25));
    now = getTask(ctx, t.id);
  }
  return now;
}

export function mintApprovalToken(ctx: TasksCtx, t: Task): string {
  if (!ctx.seal) raise(ctx, "internal.unavailable", "Approvals are not available right now.", { service: "seal" });
  const claims: ApprovalClaims = {
    v: 1,
    task: t.id,
    hold: t.source?.kind === "gate" ? t.source.id : null,
    decision: t.decisionId ?? null,
    hash: t.payloadHash ?? null,
    by: ctx.principal.id,
    forPerson: ctx.actingFor ?? null,
    device: ctx.device ?? null,
    exp: ctx.now() + TOKEN_MINUTES * 60_000,
  };
  const sealed = ctx.seal.seal(new TextEncoder().encode(JSON.stringify(claims)), "tasks.approval");
  return `apv_${b64url(JSON.stringify(sealed))}`;
}

/** The claims of a token, or null when it is not one of ours. The caller still checks the claims against the hold and the clock. */
export function readApprovalToken(ctx: TasksCtx, token: string): ApprovalClaims | null {
  if (!ctx.seal || !token.startsWith("apv_")) return null;
  try {
    const sealed = JSON.parse(unb64url(token.slice(4))) as { keyId: string; nonce: string; bytes: string };
    const claims = JSON.parse(new TextDecoder().decode(ctx.seal.unseal(sealed))) as ApprovalClaims;
    return claims && claims.v === 1 && typeof claims.task === "string" && typeof claims.exp === "number"
      ? claims
      : null;
  } catch {
    return null;
  }
}

// ---- tasks.act ----

/** A key a person types as the answer, the reason or a change is in their own Vault before the task, its history or the chat it came from hears of it. */
export async function act(ctx: TasksCtx, input: In): Promise<unknown> {
  if (!visibleTo(ctx, getTask(ctx, input.taskId))) raise(ctx, "permission.not_found", "That task is not available.");
  const [note, answer, edits] = await valueWithoutKeys(ctx, [input.note, input.answer, input.edits]);
  return decide(ctx, { ...input, ...clean({ note, answer, edits }) });
}

const DAY = 86_400_000;

function later(ctx: TasksCtx, t: Task, key: string): unknown {
  if (ctx.principal.kind !== "person")
    raise(ctx, "validation.precondition_failed", "Only a person puts this away for later.", { reason: "wrong_actor" });
  const until = ctx.now() + DAY;
  if (putAway(ctx, t, until)) touchAndTell(ctx, ctx.db, "task.snoozed", t, { until }, { type: "snoozed", by: ctx.principal.id });
  return { task: out(ctx, t), result: { action: key } };
}

async function decide(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  if (!visibleTo(ctx, t)) raise(ctx, "permission.not_found", "That task is not available.");
  // a held request is for a person to decide: an agent (or any caller but a person or the host) pressing it is refused outright, so it never makes a second card for the same act
  if (t.source?.kind === "gate" && ctx.principal.kind !== "person" && !isTrustedService(ctx.principal))
    raise(ctx, "permission.no_grant", "A held request is for a person to decide.");
  const who = whoOn(ctx, t, "act");
  const key = String(input.action ?? "");
  const note = typeof input.note === "string" ? input.note.trim() : "";

  if (!isOpen(t.state) && key !== "reopen") {
    if (t.handledBy !== undefined && t.handledBy !== who.id)
      raise(ctx, "validation.precondition_failed", `Handled by ${t.handledBy}.`, {
        reason: "handled",
        handledBy: t.handledBy,
      });
    // a press on a card that is behind the truth: the decision stands, and the person is told so
    raise(
      ctx,
      "validation.precondition_failed",
      isRequest(t.kind) ? ALREADY_DECIDED : `This task is ${t.state === "done" ? "done" : "canceled"} already.`,
      { reason: "closed" },
    );
  }
  if (isOpen(t.state) && t.expiresAt !== undefined && ctx.now() > t.expiresAt)
    raise(ctx, "permission.expired", "This request expired. Ask for it again.", { expiresAt: t.expiresAt });
  const own = OWN_CAPABILITY[key];
  if (own) raise(ctx, "validation.precondition_failed", `Use ${own} for that.`, { reason: "own_capability", cap: own });
  const offered = t.actions.length > 0 ? t.actions.map((a) => a.key) : KIND_ACTIONS[t.kind].map((a) => a.key);
  const allowed = ACT_KEYS[t.kind].filter((k) => t.kind === "work" || t.kind === "signature" || offered.includes(k));
  if (!allowed.includes(key))
    raise(ctx, "validation.precondition_failed", `A ${t.kind} task has no action called ${key}.`, {
      reason: "unknown_action",
      allowed,
    });
  const def = t.actions.find((a) => a.key === key) ?? KIND_ACTIONS[t.kind].find((a) => a.key === key);
  // a choice picked on a question is the answer: a note is only needed where nothing was given
  const answered = key === "answer" && input.answer !== undefined && input.answer !== null;
  // a no to a request needs no reason: with one the agent learns from it, without one it means not now. The action still says "required", because the screens offer the field by it
  const plainNo = t.kind === "approve" && key === "reject";
  if (def?.note === "required" && !note && !answered && !plainNo)
    raise(ctx, "validation.precondition_failed", key === "answer" ? "Pick a choice or write the answer." : "Add a note so the sender knows what to change.", {
      reason: "note_required",
    });
  // Allow is on the words the person read: a page that still shows older ones says so by what it sends back, or by sending nothing
  const shown = key === "approve" ? shownDigest(t) : undefined;
  if (shown !== undefined && input.digest !== shown)
    raise(
      ctx,
      "validation.precondition_failed",
      input.digest === undefined ? "Open this and read it, then allow it. Nothing was sent." : "This changed since you read it, so nothing was sent. Read it again, then allow it.",
      { reason: "changed" },
    );
  // "Later" on a question that several people can answer keeps it for the others: hidden from this one until tomorrow
  const holder = actionableSlot(t.state);
  if (key === "dismiss" && holder && isShared(t[holder])) {
    // refused here: falling through would be the old Later, which puts it away for everybody
    if (!actionableByMe(ctx, t))
      raise(ctx, "validation.precondition_failed", "Only the person this task is waiting on can snooze it.", { reason: "wrong_actor" });
    return later(ctx, t, key);
  }
  const asked = chatAsk(t);
  // a plan sent back is finished as a request: the agent hears why and proposes again, as a new task
  // a held act or request that is not approved ends there (Canceled, shown as "Not approved"): there is no work to go back to, and it leaves Needs you
  const to = (asked?.planId !== undefined || t.kind === "approve") && key === "reject" ? "canceled" : targetFor(t, key);
  if (to === null)
    raise(ctx, "validation.precondition_failed", `That cannot be done while the task is ${t.state}.`, {
      reason: "illegal_transition",
      state: t.state,
      action: key,
    });

  // a bare Decline from a list decides the request itself: the request, every approver's task, the requester and the agent all follow from its own capability
  const request = key === "cannot" ? requestOf(t) : undefined;
  if (request) {
    if (!ctx.call) raise(ctx, "internal.unavailable", "Requests are not available right now.", { service: "call" });
    await ctx.call(request.cap, clean({ requestId: request.id, note: note || undefined }));
    return { task: out(ctx, getTask(ctx, t.id)), result: { action: key, declined: true } };
  }

  const gate = t.source?.kind === "gate" ? t.source : undefined;
  const edits = input.edits as Record<string, unknown> | undefined;
  if (gate && edits && Object.keys(edits).length > 0)
    raise(ctx, "validation.field_locked", "A held act is approved exactly as it was shown.", { field: "edits" });

  const policy: Policy = readPolicy(ctx.db);
  if (to === "doing") await mayStartWaiting(ctx, t);
  await checkMaker(ctx, t, to);
  const checked = checkMove(ctx, t, to, { note }, policy); // nothing is written or released before every rule has passed

  const result: Record<string, unknown> = { action: key };
  // memory decides what it remembers, whichever way the yes comes: it saves the fact and closes this card. What it refuses, the person hears, and the card stays
  const promotionId = promotionOf(t);
  if (promotionId !== undefined && (key === "approve" || key === "reject")) {
    if (!ctx.call) raise(ctx, "internal.unavailable", "Memory is not available right now.", { service: "call" });
    if (key === "approve") await ctx.call("memory.promotion.approve", { promotionId });
    else await denyPromotion(ctx, promotionId, note);
    const now = getTask(ctx, t.id);
    if (!isOpen(now.state)) return { task: out(ctx, now), result };
  }
  if (gate && (key === "approve" || key === "reject")) {
    if (key === "approve") {
      if (!ctx.call) raise(ctx, "internal.unavailable", "Approvals are not available right now.", { service: "call" });
      if (ctx.principal.kind === "person" && !ctx.device)
        raise(ctx, "validation.precondition_failed", "Approve from a signed-in device.", { reason: "device_required" });
      const ready = await heldTaskReady(ctx, t);
      // pressed before the held mail was ready, there was nothing to compare with yet: compare again now
      const late = shownDigest(ready);
      if (late !== undefined && input.digest !== late)
        raise(ctx, "validation.precondition_failed", "Open this and read it, then allow it. Nothing was sent.", { reason: "changed" });
      const token = mintApprovalToken(ctx, ready);
      const r = (await ctx.call("gate.release", { holdId: gate.id, taskId: t.id, approvalToken: token })) as {
        result?: unknown;
      } | null;
      result.released = true;
      // the Gate wrote on this task while it sent (when queued mail leaves): keep it, or saving the copy read before the send would take it away
      const leaves = getTask(ctx, t.id).workingNotes["gate.leaves_at"];
      if (leaves !== undefined) t.workingNotes = { ...t.workingNotes, "gate.leaves_at": leaves };
      if (r && r.result !== undefined) result.sent = r.result;
    } else if (ctx.call) {
      await ctx.call("gate.deny", clean({ holdId: gate.id, taskId: t.id, mode: "send_back", note: note || undefined }));
      result.denied = true;
    }
  }
  // a question or a plan is decided in its chat, one way wherever the press came from: the block closes, the card follows, and the agent that asked is woken
  // "Not now" is not a decision: it leaves the person's list, the question stays open in its chat and the agent hears nothing
  if (asked && key !== "dismiss") result.answered = await decideInChat(ctx, t, asked, key, input.answer, note);
  if (input.answer !== undefined && (t.kind === "answer" || t.kind === "unblock")) {
    t.workingNotes = { ...t.workingNotes, answer: JSON.stringify(input.answer), ...answeredBy(ctx) };
    result.answer = input.answer;
  } else if (note !== "" && (t.kind === "answer" || t.kind === "unblock") && key !== "dismiss" && key !== "cannot") {
    // an answer typed as a note is the answer: the agent that asked reads it from the task
    t.workingNotes = { ...t.workingNotes, answer: JSON.stringify(note), ...answeredBy(ctx) };
  }
  if (edits && Object.keys(edits).length > 0) t.workingNotes = { ...t.workingNotes, edits: JSON.stringify(edits) };

  const applied = commitMove(ctx, t, to, checked);
  if (applied.took) await syncThread(ctx, t);
  if (t.kind === "approve" && key === "reject")
    emitTask(
      ctx,
      ctx.db,
      "task.rejected",
      t,
      { by: ctx.principal.id, note },
      { type: "rejected", by: ctx.principal.id, ...(note ? { note } : {}) },
    );
  if (applied.handled)
    emitTask(ctx, ctx.db, "task.handled", t, { by: ctx.principal.id }, { type: "handled", by: ctx.principal.id });

  // continue the source at once; a failure here is reported in the result, never undoes the decision
  if (
    t.source?.kind === "run" &&
    ctx.call &&
    to !== "canceled" &&
    (key === "approve" || key === "answer" || key === "resolved")
  ) {
    const wr = t.workingNotes.wait_reason;
    const reason =
      wr === "approval" || wr === "background" || wr === "key" ? wr : t.kind === "unblock" ? "background" : "approval";
    try {
      await ctx.call("runs.resume", { runId: t.source.id, reason });
      result.resumed = true;
      markResumed(ctx, t.id);
    } catch (e) {
      result.resumed = false;
      result.resumeError = (e as { error?: { code?: string } }).error?.code ?? "internal.unexpected";
    }
  }
  return { task: out(ctx, t), result };
}

/** Who gave the answer, kept beside it: the one who pressed, never the person an agent works for, so an agent's answer is not read as a person's. */
const answeredBy = (ctx: TasksCtx): Record<string, string> => ({
  [ANSWERED_BY]: JSON.stringify({ kind: ctx.principal.kind, id: ctx.principal.id }),
});

// ---- a request another module owns ----

/** The access or key request a task stands for: it is decided by its own capability, never by closing one approver's copy. */
function requestOf(t: Task): { cap: "access.requests.decline" | "vault.requests.decline"; id: string } | undefined {
  for (const b of t.blocks) {
    const id = (b.data as { requestId?: unknown } | null)?.requestId;
    if (typeof id !== "string") continue;
    if (b.type === "access_request") return { cap: "access.requests.decline", id };
    if (b.type === "vault_request") return { cap: "vault.requests.decline", id };
  }
  return undefined;
}

// ---- a question or a plan from a chat ----

interface ChatAsk {
  threadId: string;
  blockId: string;
  planId?: string;
}

/** The block a request stands for, when a chat asked it (chat.question.ask, chat.plan.propose). */
export function chatAsk(t: Task): ChatAsk | undefined {
  const blockId = t.workingNotes[CHAT_BLOCK];
  if (t.source?.kind !== "chat" || !blockId) return undefined;
  const planId = t.workingNotes[CHAT_PLAN];
  return { threadId: t.source.id, blockId, ...(planId ? { planId } : {}) };
}

/** Words typed against a question become its answer shape: an option named by its label or key is picked, anything else is the typed answer the question may or may not take. */
function answerOf(t: Task, given: unknown, note: string): unknown {
  if (given !== undefined) return given;
  const q = (t.blocks[0]?.data ?? {}) as { options?: Array<{ key?: unknown; label?: unknown }> };
  const typed = note.toLowerCase();
  const hit = (q.options ?? []).find(
    (o) => String(o.key).toLowerCase() === typed || String(o.label).toLowerCase() === typed,
  );
  return hit ? { keys: [hit.key] } : { keys: [], text: note };
}

async function decideInChat(
  ctx: TasksCtx,
  t: Task,
  a: ChatAsk,
  key: string,
  given: unknown,
  note: string,
): Promise<boolean> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Chats are not available right now.", { service: "call" });
  if (a.planId !== undefined) {
    if (key === "approve") await ctx.call("chat.approve_plan", { threadId: a.threadId, planId: a.planId });
    else await ctx.call("chat.plan.reject", clean({ threadId: a.threadId, planId: a.planId, note: note || undefined }));
    return true;
  }
  if (given === undefined && note === "")
    raise(ctx, "validation.precondition_failed", "Write the answer.", { reason: "answer_required" });
  await ctx.call("chat.answer_block", { threadId: a.threadId, blockId: a.blockId, answer: answerOf(t, given, note) });
  return true;
}

// ---- tasks.delegate and tasks.escalate ----

/** Who takes a request in place of this person: a stand-in who may open it. `self`: the person comes first, unless they are away. */
async function nextHolder(ctx: TasksCtx, t: Task, person: string, self?: true): Promise<Assignee | undefined> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Handing over is not available right now.", { service: "call" });
  const r = (await ctx.call("notifications.delegate.resolve", { person, resource: { type: "task", id: t.id }, ...(self && { self }) })) as {
    delegate?: { kind: "person" | "role"; id: string };
  } | null;
  return r?.delegate ? { kind: r.delegate.kind, id: r.delegate.id } : undefined;
}

export async function delegate(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  guardGateSlots(ctx, t);
  guardPersonOnly(ctx, t);
  if (!isOpen(t.state))
    raise(ctx, "validation.precondition_failed", "A finished task cannot be handed over.", { reason: "closed" });
  if (!isRequest(t.kind))
    raise(ctx, "validation.precondition_failed", "Only a request is handed over. Use tasks.assign for work.", {
      reason: "not_a_request",
    });
  const slot = actionableSlot(t.state);
  if (!slot) raise(ctx, "validation.precondition_failed", "Nothing is waiting on anyone.", { reason: "closed" });
  if (!actionableByMe(ctx, t) && !isTrustedService(ctx.principal))
    raise(ctx, "validation.precondition_failed", "Only the person this request is waiting on can hand it over.", {
      reason: "wrong_actor",
    });
  guardBudgetCard(ctx, t);
  const said = input.to as Assignee;
  if (!said || typeof said.id !== "string" || said.id.trim() === "")
    raise(ctx, "validation.bad_input", "Say who gets it.", { errors: ["/to/id: required"] });
  const { to } = await byId(ctx, { to: said });
  // delegation never widens access: the person chosen gets it when they are there and may open it, else the first of their stand-ins who may
  let passedTo: Assignee | undefined = to;
  if (to.kind === "person") passedTo = await nextHolder(ctx, t, to.id, true);
  if (!passedTo)
    raise(ctx, "validation.precondition_failed", "Nobody in that chain can act on this request.", {
      reason: "nobody_can_act",
    });
  if (sameAssignee(passedTo, t[slot]))
    raise(ctx, "validation.precondition_failed", "It is with them already.", { reason: "same_holder" });
  await checkOutside(ctx, [passedTo]);
  const policy = readPolicy(ctx.db);
  if (!policy.allowSelfReview) keepsPerson(ctx, t, slot, passedTo);
  if (
    slot === "approver" &&
    policy.requireHumanApprover &&
    (passedTo.kind === "agent" || passedTo.kind === "automation")
  ) {
    raise(ctx, "validation.precondition_failed", "This Space needs a person to approve.", {
      reason: "human_approver_required",
    });
  }
  await refuseHandover(ctx, t, passedTo);
  await namesFor(ctx, t, passedTo);
  const safe = await withKeysKept(ctx, input, ["note"]);
  if (safe) return delegate(ctx, safe);
  const from = ctx.principal.id;
  t[slot] = passedTo;
  delete t.takenBy;
  delete t.takenAt;
  delete t.snoozedUntil;
  t.workingNotes = withoutAway(t.workingNotes);
  const note = typeof input.note === "string" && input.note.trim() ? input.note.trim() : undefined;
  touchAndTell(ctx, ctx.db, "task.delegated", t, { from, to, passedTo }, clean({ type: "delegated", by: from, note }));
  await syncThread(ctx, t);
  return { task: out(ctx, t), passedTo };
}

export async function escalate(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  guardGateSlots(ctx, t);
  guardPersonOnly(ctx, t);
  if (keptFrom(ctx, t))
    raise(ctx, "validation.precondition_failed", "This waits for somebody else, and only a person passes it on.", { reason: "wrong_actor" });
  guardBudgetCard(ctx, t);
  const slot = isOpen(t.state) ? actionableSlot(t.state) : null;
  if (!slot) raise(ctx, "validation.precondition_failed", "A finished task is not escalated.", { reason: "closed" });
  const holder = t[slot];
  if (!holder) raise(ctx, "validation.precondition_failed", "Nobody holds this step.", { reason: "no_holder" });
  if (holder.kind === "group" || holder.kind === "role")
    raise(ctx, "validation.precondition_failed", "It is with a role already.", { reason: "already_role" });
  const person = holder.kind === "agent" ? (t.responsible ?? holder.id) : holder.id;
  const target = await nextHolder(ctx, t, person);
  if (!target || sameAssignee(target, holder))
    raise(ctx, "validation.precondition_failed", "There is nobody to pass it to.", { reason: "no_delegate" });
  await refuseHandover(ctx, t, target);
  await namesFor(ctx, t, target);
  t[slot] = target;
  delete t.takenBy;
  delete t.takenAt;
  delete t.snoozedUntil;
  touchAndTell(
    ctx,
    ctx.db,
    "task.escalated",
    t,
    { to: target, reason: input.reason, by: ctx.principal.id },
    { type: "escalated", by: ctx.principal.id },
  );
  await syncThread(ctx, t);
  return { task: out(ctx, t) };
}

// ---- stuck tasks ----

export type StuckWhy = "unblock_waiting" | "idle_agent" | "waiting_on_decision";
export interface Stuck {
  taskId: string;
  why: StuckWhy;
  since: number;
  /** who should look: the agent's owner, else the creator */ notify: string;
}
export const STUCK_IDLE_MS = 24 * 3_600_000;

/** Open tasks that stopped moving: an Unblock nobody answered, an agent task that went quiet while Doing, a review or approval nobody decided.
 *  The scheduler and the Home at-risk read call this; it only reads. A snoozed request is not stuck, it is waiting for its time. */
export function findStuck(ctx: TasksCtx, o: { idleMs?: number } = {}): Stuck[] {
  const now = ctx.now();
  const idle = o.idleMs ?? STUCK_IDLE_MS;
  const rows = allTasks(ctx.db, `c.state NOT IN ('done', 'canceled') AND ${NOT_ARCHIVED}`);
  const idx = openIndex(ctx.db);
  const result: Stuck[] = [];
  // a task that already asked a person something is that one question, not also a quiet task: nobody hears the same thing twice
  const asking = new Set(rows.filter((t) => t.kind === "unblock").map((t) => t.parentTaskId));
  for (const t of rows) {
    if (t.snoozedUntil !== undefined && t.snoozedUntil > now) continue;
    const notify = t.responsible ?? t.createdBy;
    if (
      t.kind === "unblock" &&
      t.parentTaskId !== undefined &&
      idx.open.has(t.parentTaskId) &&
      now - t.updatedAt >= idle
    ) {
      const parent = rows.find((p) => p.id === t.parentTaskId);
      result.push({
        taskId: t.parentTaskId,
        why: "unblock_waiting",
        since: t.updatedAt,
        notify: parent?.responsible ?? parent?.createdBy ?? notify,
      });
    } else if (t.state === "doing" && t.assigned.kind === "agent" && !asking.has(t.id) && now - t.updatedAt >= idle) {
      result.push({ taskId: t.id, why: "idle_agent", since: t.updatedAt, notify });
    } else if (
      (t.state === "in_review" || t.state === "awaiting_approval") &&
      !isRequest(t.kind) &&
      now - t.updatedAt >= idle
    ) {
      result.push({ taskId: t.id, why: "waiting_on_decision", since: t.updatedAt, notify });
    }
  }
  return result.sort((a, b) => a.since - b.since || (a.taskId < b.taskId ? -1 : 1));
}
