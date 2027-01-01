// What happens to a hold after it is parked (ARCH 4.6): release (approve), deny, expire (timeout escalation or drop), and the sweep that applies due timeouts.
// Approving goes through tasks.act, which mints a sealed approval token bound to this task, this hold, its decision id and payload hash, the approver and the device, valid 10 minutes.
// gate.release opens that token with ctx.seal, checks every claim against the hold, then re-invokes the parked call as its original caller with the token (the host lets exactly this payload through).
// Held -> sending is one guarded UPDATE, so two taps send once. A failed send goes back to held with its error: the person approved it and may try again.
import { waitsWhileAway } from "./away.ts";
import { moreReaders, taskReaders } from "./task-readers.ts";
import { nameTaken } from "./name-taken.ts";
import { outwardOf } from "../../../lib/outward.ts";
import { actOf, cut, getHold, holdsWhere, raise, saveHold, sha, withAbout } from "../projections.ts";
import type { Assignee, GateCtx, Hold } from "../projections.ts";
import { isHostService, isTrustedService } from "../../../lib/trust.ts";
import { addStepTargets } from "./grants.ts";
import { linkedHold } from "./linked.ts";
import { standsFor } from "../stands.ts";
import { goneName } from "./hold-gone.ts";
import { goneId } from "../../../lib/gone-words.ts";
import { pinFiles } from "../../../lib/pinned-files.ts";
import type { Pin } from "../../../lib/pinned-files.ts";
import { pinWords } from "../../../lib/pinned-words.ts";
import type { Words } from "../../../lib/pinned-words.ts";
import { matterLine } from "./matter.ts";
import { ERROR_WORDS } from "../../../lib/words/errors.ts";
import { rewriteHeld } from "../stands-mail.ts";
import { registry } from "../../../generated/registry.ts";

/** What a person reads when they allow something this version of Vyre no longer does: the request is older than the change. */
const GONE: Record<string, string> = {
  "files.share_external":
    "Vyre no longer makes links to files for people outside. Send the file by mail instead. Say no to close this request.",
};
const goneWords = (cap: string): string =>
  GONE[cap] ?? "Vyre no longer does this, so nothing was sent. Say no to close this request.";
/** Every capability this version serves. A held request for any other was made before an update: nothing can send it. */
const SERVED = new Set<string>(registry.capabilities.map((c) => c.name));

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- the approval token (format owned by module tasks, handlers/act.ts) ----

interface Claims {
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
const unb64url = (s: string): string =>
  atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));

function readToken(ctx: GateCtx, token: string): Claims | null {
  if (!ctx.seal || !token.startsWith("apv_")) return null;
  try {
    const sealed = JSON.parse(unb64url(token.slice(4))) as { keyId: string; nonce: string; bytes: string };
    const c = JSON.parse(new TextDecoder().decode(ctx.seal.unseal(sealed))) as Claims;
    return c && c.v === 1 && typeof c.task === "string" && typeof c.exp === "number" && typeof c.by === "string"
      ? c
      : null;
  } catch {
    return null;
  }
}

// ---- shared steps ----

/** Cancel the timers of a hold (best effort: a timer that fires late finds the hold decided and does nothing). */
async function cancelSchedules(ctx: GateCtx, h: Hold): Promise<void> {
  if (!ctx.call) return;
  for (const id of [h.expireSchedule, h.backstopSchedule]) {
    if (!id) continue;
    try {
      await ctx.call("scheduler.cancel", { scheduleId: id });
    } catch {
      /* already fired or gone */
    }
  }
  delete h.expireSchedule;
  delete h.backstopSchedule;
}

/** Tell the waiting Run the hold is settled (best effort: the Run reads the Gate event either way). */
async function resumeRun(ctx: GateCtx, h: Hold): Promise<void> {
  if (!h.runId || !ctx.call) return;
  try {
    await ctx.call("runs.resume", { runId: h.runId, reason: "approval" });
  } catch {
    /* the Run may have been stopped */
  }
}

function settle(ctx: GateCtx, h: Hold, state: "approved" | "denied" | "expired", by: string): void {
  h.state = state;
  h.decidedAt = ctx.now();
  h.decidedBy = by;
  delete h.sendingAt;
  saveHold(ctx.db, h);
  // nothing went, so there is nothing to learn from: the first wording is not kept
  if (state !== "approved") ctx.db.run("UPDATE gate_holds SET first_words = NULL WHERE id = ?", h.id);
}

// The person the agent works for. A call only a person may make is held as that person's own, with the agent as the one who asked, and nobody stands in actingFor: without this the answer names no person,
// and a wake that names nobody does not run. Always the one it was asked of, never the one who answered.
const personOf = (h: Hold): string | undefined =>
  h.actingFor ?? (h.askedBy?.kind === "agent" && h.principal.kind === "person" ? h.principal.id : undefined);

// The agent that made the held call, so an answer wakes it (modules/engine held-notes.ts). Never the chat it came from: the people on the card may not be in that chat, and the note would tell them it is there.
// The server asks gate.holds.chat for it
const payloadOf = (h: Hold, extra: Record<string, unknown>): Record<string, unknown> => ({
  holdId: h.id,
  act: h.act,
  taskId: h.taskId,
  capName: h.capName,
  ...(h.askedBy ? { askedBy: h.askedBy } : {}),
  ...(h.principal.kind === "agent" ? { agentId: h.principal.id } : {}),
  ...(personOf(h) ? { actingFor: personOf(h) } : {}),
  ...extra,
});
const emitGate = (ctx: GateCtx, name: string, h: Hold, extra: Record<string, unknown>): void => {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payloadOf(h, extra))) if (v !== undefined) clean[k] = v;
  ctx.emit(name, `task/${h.taskId}`, clean, { vis: "participants" });
};

// ---- who decides ----

const asAssignee = (v: unknown): Assignee | null =>
  v && typeof v === "object" && typeof (v as Assignee).id === "string" && typeof (v as Assignee).kind === "string"
    ? { kind: (v as Assignee).kind, id: (v as Assignee).id }
    : null;

/** A task slot moved: the hold follows it, and the move is written down. Only a hold still waiting, and never a person-only one. */
export async function syncApprover(
  ctx: GateCtx,
  event: { name: string; payload: Record<string, unknown> },
): Promise<string[]> {
  const p = event.payload,
    taskId = typeof p["taskId"] === "string" ? p["taskId"] : "";
  if (!taskId) return [];
  const how = event.name === "task.assigned" ? "assigned" : event.name === "task.delegated" ? "delegated" : "escalated";
  if (how === "assigned" && p["slot"] !== "approver") return [];
  const to = asAssignee(how === "delegated" ? p["passedTo"] : p["to"]);
  if (!to) return [];
  const h = holdsWhere(ctx.db, "task_id = ? AND state = 'held'", taskId)[0];
  if (!h || h.rule.personOnly || actOf(h.act).personOnly || (h.approver.kind === to.kind && h.approver.id === to.id)) return [];
  const by = typeof p["by"] === "string" ? p["by"] : typeof p["from"] === "string" ? p["from"] : undefined;
  // only a move made by someone who may decide the hold is followed (a member with Edit on the task can write the slot, but that does not hand them the approval); a move onto the mover needs the same
  if (!(await mayMove(ctx, h, by))) {
    ctx.log?.warn("gate.approver_move_refused", { holdId: h.id, taskId, by: by ?? null, to, how });
    return [];
  }
  const from = h.approver;
  h.approver = to;
  saveHold(ctx.db, h);
  ctx.emit(
    "gate.approver_moved",
    `task/${taskId}`,
    { holdId: h.id, act: h.act, taskId, from, to, ...(by ? { by } : {}), how },
    { vis: "participants" },
  );
  return [h.id];
}

/** May this person move the hold's approval on? The current approver, a member of its role or group, someone holding Manage on its task, or a trusted service (the timeout sweep). Nobody else, and an agent never. */
async function mayMove(ctx: GateCtx, h: Hold, by: string | undefined): Promise<boolean> {
  if (!by) return false;
  if (by.startsWith("svc_") && isTrustedService({ kind: "service", id: by })) return true;
  const a = h.approver;
  if ((a.kind === "person" || a.kind === "agent" || a.kind === "automation") && a.id === by) return a.kind === "person";
  if (!ctx.call) return false;
  try {
    if (a.kind === "role") {
      const r = (await ctx.call("access.roles.get", { roleId: a.id })) as { holders?: Array<{ id?: string }> } | null;
      if (r?.holders?.some((x) => x.id === by)) return true;
    } else if (a.kind === "group") {
      const g = (await ctx.call("access.groups.get", { groupId: a.id })) as { members?: Array<{ id?: string }> } | null;
      if (g?.members?.some((x) => x.id === by)) return true;
    }
    const d = (await ctx.call("access.check", {
      principal: { kind: "person", id: by },
      action: { level: "manage" },
      resource: { type: "task", id: h.taskId },
    })) as { decision?: { effect?: string } } | null;
    return d?.decision?.effect === "allow";
  } catch (e) {
    ctx.log?.warn("gate.approver_move_unchecked", { holdId: h.id, taskId: h.taskId, by, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}

/**
 * May this releaser decide the hold? The one it waits on now (a person, or a member of its role or group, read from their own roles); or someone the Space's own grants let act on its task (the owner approves a
 * member's agent's send: that is how the product works and tests hold it); or, where the Space names agents for a low-risk act, an agent. Moving the task's slot changes who it waits on (gate.approver_moved),
 * so an approval handed on by anyone is followed by the hold. A person-only act never reaches here: it is judged before, by identity alone.
 */
async function decides(ctx: GateCtx, h: Hold, claims: Claims): Promise<boolean> {
  const a = h.approver;
  if (ctx.principal.kind === "agent" && !h.rule.peopleOnly) return true;
  if (
    (a.kind === "person" || a.kind === "agent" || a.kind === "automation") &&
    (ctx.principal.id === a.id || claims.forPerson === a.id)
  )
    return true;
  if ((a.kind === "role" || a.kind === "group") && ctx.call) {
    try {
      const me = (await ctx.call("identity.whoami", {})) as { roles?: unknown; groups?: unknown } | null;
      const have = a.kind === "role" ? me?.roles : me?.groups;
      if (Array.isArray(have) && have.includes(a.id)) return true;
    } catch {
      /* falls to the grants */
    }
  }
  return (
    !!ctx.authorize &&
    !!h.taskId &&
    ctx.authorize({ perm: null, level: "manage" }, { type: "task", id: h.taskId }).effect === "allow"
  );
}

// ---- what the person read is what goes out ----

const CHANGED = "This changed while it waited, so nothing was sent. Read it again, then allow it.";
const UNCHECKED = "Vyre can not check whether this changed, so nothing was sent. You may not be able to open something it carries: ask its owner to share it with you, then allow it again, or deny this.";
const TABLE_CHANGED = "The table changed after this was asked, so nothing was done. This question is closed. It can be asked again for the table as it is now.";
// the door refused the yes itself: whoever could change who is in the project when it was asked, can not now
const NO_LONGER_LEADS = "You can no longer change who is in this project, so nothing was done.";
const BEFORE_UPDATE = "This was asked before an update, so nothing was sent yet. Read it again, then allow it.";

const UNREAD_NAME = "Vyre could not read what this deletes just now, so nothing was deleted. Try again in a moment, or say no.";
const renamed = (now: string): string => `It is called \u201c${now}\u201d now, not what this card says, so nothing was deleted. This question is closed. It can be asked again.`;

/** A held delete says the name of the thing (hold-gone.ts). The yes is for the name that was read, so it is looked up again, as the person who pressed, before anything goes. */
async function sameName(ctx: GateCtx, h: Hold, by: string): Promise<void> {
  if (!goneId(h.capName, (h.input ?? {}) as Record<string, unknown>)) return;
  const got = (await ctx.call?.("tasks.get", { taskId: h.taskId })) as { task?: { blocks?: Array<{ data?: { gone?: unknown } }> } } | null | undefined;
  const said = got?.task?.blocks?.map((b) => b.data?.gone).find((g) => typeof g === "string");
  if (said === undefined) return;
  const now = await goneName(ctx, h.capName, h.input, [{ kind: "person", id: by }]);
  if (now === said) return;
  if (now === undefined) raise(ctx, "validation.precondition_failed", UNREAD_NAME, { reason: "unchecked" });
  await closeAsked(ctx, h, renamed(now), "validation.precondition_failed");
}

/** The question can never go as it was shown: the ordinary drop, so the task closes and whoever asked is told, as for any no. */
async function closeAsked(ctx: GateCtx, h: Hold, why: string, code: "validation.precondition_failed" | "permission.no_grant"): Promise<never> {
  ctx.db.run("UPDATE gate_holds SET sending_at = NULL, error = ? WHERE id = ? AND state = 'held'", why, h.id); // the drop refuses a hold that is on its way out
  await ctx.call?.("gate.deny", { holdId: h.id, taskId: h.taskId, mode: "drop", note: why });
  return raise(ctx, code, why, { reason: "closed" });
}

/** Read the things the held call points at again. If any differs from what the card showed, the card is redrawn to say so and nothing is sent; the next Allow is on what they see then. */
export async function sameAsRead(ctx: GateCtx, h: Hold): Promise<{ files: Pin[]; words: Words[] }> {
  const now = await standsFor(ctx, h.capName, h.input, h);
  // a request from before marks were kept: nothing says what the person read, so anything it points at is shown once more
  const points = now.unread || now.about.length > 0 || now.files.length > 0 || now.words.length > 0;
  if (h.stands ? !now.unread && now.mark === h.stands : !points) return now;
  // never drawn again: a card that changes under the hand is pressed without being read. The agent is told, and asks again with the names as they are now
  if (h.capName === "schema.apply" && !now.unread) return await closeAsked(ctx, h, TABLE_CHANGED, "validation.precondition_failed");
  const why = h.stands ? CHANGED : BEFORE_UPDATE;
  let { unread, mark } = now;
  let rewritten = false;
  // the words of a draft changed: the held call is written out again from the draft, and the card with it
  if (!unread && mark.split(".")[1] !== h.stands?.split(".")[1]) {
    rewritten = await rewriteHeld(ctx, h, why);
    if (rewritten) mark = (await standsFor(ctx, h.capName, h.input, h)).mark;
    else unread = true;
  }
  const note = unread ? UNCHECKED : why;
  if (!rewritten) {
    const got = (await ctx.call?.("tasks.get", { taskId: h.taskId })) as { task?: { blocks?: Array<{ type: string; v: number; data: unknown }> } } | null;
    await ctx.call?.("tasks.held_revise", { taskId: h.taskId, blocks: withAbout(got?.task?.blocks ?? [], now.about, [await matterLine(ctx, h), note].filter((x) => x !== "").join("\n")), payloadHash: h.payloadHash });
  }
  // an unread look keeps the old mark, so that once it can be read it is compared with what the card showed
  ctx.db.run("UPDATE gate_holds SET stands = ?, error = ?, edited = CASE WHEN ? THEN edited ELSE 1 END WHERE id = ? AND state = 'held'", unread ? (h.stands ?? null) : mark, note, unread ? 1 : 0, h.id);
  raise(ctx, "validation.precondition_failed", note, { reason: unread ? "unchecked" : "changed" });
}

/** Refusals that are about who may, not about this attempt. */
const RIGHTS = new Set(["permission.no_grant", "permission.role_lacks_permission", "permission.not_contained"]);
// a share is refused for what was asked, not for how things stand this minute: the same press fails the same way every time
const SHARING = new Set(["access.share", "access.unshare", "vault.share", "vault.unshare"]);
// a goal that changed, started or ended since it was shown. The event that takes the question back skips one that is being answered, so the answer closes it (goal-changed.ts)
const goalMovedOn = (cap: string, reason: unknown): boolean =>
  (cap === "goals.confirm" || cap === "goals.resume") && (reason === "goal_changed" || reason === "not_draft" || reason === "not_paused");
const neverWorks = (cap: string, code: string): boolean =>
  RIGHTS.has(code) || (SHARING.has(cap) && (code.startsWith("permission.") || code.startsWith("validation."))) ||
  // an import whose preview, file or records moved on since it was asked about can never go as shown: it is asked again from a new preview
  (cap === "import.commit" && code === "validation.precondition_failed") ||
  // a change of a table that does not fit the table (it is gone, or there already) does not fit it at the next press either
  (cap === "schema.apply" && code.startsWith("validation.")) ||
  // somebody who has an open invitation already, or an address that is not one
  nameTaken(cap, code) ||
  (cap === "members.invites.create" && (code === "validation.duplicate" || code === "validation.bad_input"));

/**
 * The held call runs as whoever asked, so "signed out" is about them and never about the person who pressed Allow. The same code also means "your Vault is locked, sign in first", with the asker still here,
 * so the code alone never closes a question: only the Space saying it no longer has the asker (or the person they act for) does. Vyre's own services are not people of the Space, so theirs stay open.
 */
async function askerGone(ctx: GateCtx, h: Hold): Promise<boolean> {
  if (isHostService(h.principal)) return false;
  const who = [{ kind: h.principal.kind, id: h.principal.id }, ...(h.actingFor && h.actingFor !== h.principal.id ? [{ kind: "person", id: h.actingFor }] : [])];
  for (const principal of who) {
    try {
      const got = (await ctx.call?.("access.principals.get", { principal })) as { principal?: { status?: unknown } } | null | undefined;
      if (got?.principal?.status === "removed") return true;
    } catch (e) {
      if ((e as { error?: { code?: string } } | null)?.error?.code === "validation.not_found") return true;
    }
  }
  return false;
}

// ---- gate.release ----

export async function release(ctx: GateCtx, input: In): Promise<unknown> {
  const h = await linkedHold(ctx, input.holdId, input.taskId);
  if (h.state !== "held")
    raise(ctx, "validation.precondition_failed", h.endedWhy === undefined ? `This hold is ${h.state} already.` : `Not needed any more. ${h.endedWhy}`, {
      reason: "not_held",
      state: h.state,
    });
  if (h.sendingAt !== undefined)
    raise(ctx, "validation.precondition_failed", "This is being sent right now.", { reason: "sending" });
  const token = String(input.approvalToken ?? "");
  const claims = readToken(ctx, token);
  if (!claims) raise(ctx, "validation.precondition_failed", "That approval is not valid.", { reason: "bad_token" });
  if (claims.exp < ctx.now())
    raise(ctx, "permission.expired", "The approval expired. Approve again.", { expiredAt: claims.exp });
  if (
    claims.task !== h.taskId ||
    claims.hold !== h.id ||
    claims.decision !== h.decisionId ||
    claims.hash !== h.payloadHash
  ) {
    raise(ctx, "validation.precondition_failed", "That approval is for something else.", { reason: "token_mismatch" });
  }
  if (claims.by !== ctx.principal.id)
    raise(ctx, "validation.precondition_failed", "That approval was given by someone else.", {
      reason: "token_mismatch",
    });
  if (claims.device !== null && claims.device !== ctx.device)
    raise(ctx, "validation.precondition_failed", "Approve from the device you started on.", {
      reason: "device_mismatch",
    });
  // an act that is the person's alone (a session using their GitHub): only the person it was asked of, from their own session, and never as someone acting for them. Whatever the task's slots say now.
  if (
    (h.rule.personOnly || actOf(h.act).personOnly) &&
    (ctx.principal.kind !== "person" ||
      h.approver.kind !== "person" ||
      claims.by !== h.approver.id ||
      claims.forPerson !== null)
  ) {
    raise(ctx, "validation.precondition_failed", "Only the person this was asked of can approve it.", {
      reason: "not_the_person",
    });
  }
  if (ctx.principal.kind !== "person" && h.rule.peopleOnly)
    raise(ctx, "validation.precondition_failed", "Only a person can approve this.", { reason: "people_only" });
  // Ask the person: it runs as them, so only their own press, from their own session, releases it. An agent acting for them, a delegate or an admin cannot.
  if (h.askedBy && (claims.by !== h.principal.id || claims.forPerson !== null || ctx.principal.kind !== "person")) {
    raise(ctx, "validation.precondition_failed", "Only the person this runs as can approve it.", {
      reason: "not_the_person",
    });
  }
  // a step of an automation is the automation's act, not the person's request: the person it runs as may approve it
  if (
    !h.askedBy &&
    h.principal.kind === "person" &&
    h.principal.id === claims.by &&
    h.rule.approvers !== "asker" &&
    !h.step
  ) {
    raise(ctx, "validation.precondition_failed", "Someone else has to approve what you asked for.", {
      reason: "self_approval",
    });
  }
  // the Gate is the one source of truth for who decides: whatever a task slot says, the releaser is the hold's current approver, or in its role (the slot moves it through gate.approver_moved)
  if (!(await decides(ctx, h, claims)))
    raise(ctx, "validation.precondition_failed", "This is waiting on someone else.", { reason: "not_the_approver" });
  if ((await sha(h.input)) !== h.inputHash)
    raise(ctx, "internal.unexpected", "The held act changed after it was parked.", { reason: "tampered" });
  if (!ctx.call) raise(ctx, "internal.unavailable", "Approvals are not available right now.", { service: "call" });

  // said before the look: there is nothing to read again for a thing that can not be done any more
  if (!SERVED.has(h.capName)) {
    const words = goneWords(h.capName);
    ctx.db.run("UPDATE gate_holds SET error = ? WHERE id = ? AND state = 'held'", words, h.id);
    raise(ctx, "validation.precondition_failed", words, { reason: "gone" });
  }

  // a task shared, linked or filed since the card was made has readers the yes was not told about
  const told = h.rule as { readers?: string[]; openers?: string[] };
  const readNow = !told.readers ? undefined : await taskReaders(ctx, h.capName, h.input, h.threadId, h.approver.id).catch(() => raise(ctx, "internal.unavailable", "Who can read this task could not be checked just now, so nothing was done. Try your yes again in a moment.", { service: "readers" }));
  if (told.readers && moreReaders(told, readNow))
    raise(ctx, "validation.precondition_failed", "More people can read this task than when you were asked. Say no, and ask for it again.", { reason: "readers_changed" });

  // held -> sending, once
  const at = ctx.now();
  const won =
    ctx.db.run(
      "UPDATE gate_holds SET sending_at = ?, error = NULL WHERE id = ? AND state = 'held' AND sending_at IS NULL AND payload_hash = ? AND json_extract(approver, '$.kind') = ? AND json_extract(approver, '$.id') = ?",
      at,
      h.id,
      h.payloadHash,
      h.approver.kind,
      h.approver.id,
    ).changes === 1;
  // the words changed since this yes was read: it was for the ones before
  if (!won && getHold(ctx, h.id).payloadHash !== h.payloadHash) raise(ctx, "validation.precondition_failed", CHANGED, { reason: "changed" });
  if (!won) raise(ctx, "validation.precondition_failed", "This is being sent right now.", { reason: "sending" });
  // read once the hold is taken, right before it goes: the less time between the look and the send, the less can change between them
  let read: { files: Pin[]; words: Words[] };
  try {
    await sameName(ctx, h, claims.by);
    read = await sameAsRead(ctx, h);
  } catch (e) {
    ctx.db.run("UPDATE gate_holds SET sending_at = NULL WHERE id = ?", h.id);
    throw e;
  }
  let result: unknown;
  const unpins = [pinFiles(read.files), pinWords(read.words)];
  const unpin = (): void => unpins.forEach((u) => u());
  try {
    result = await ctx.call(h.capName, h.input, {
      approvalToken: token,
      idempotencyKey: h.id,
      onBehalfOf: h.principal.id,
    });
  } catch (e) {
    const gone = (e as { error?: { code?: string } } | null)?.error?.code === "auth.unauthenticated" && (await askerGone(ctx, h));
    const msg = gone ? "Whoever asked for this is no longer in the Space, so nothing was done." : cut(
      String(
        (e as { error?: { message?: string }; message?: string })?.error?.message ??
          (e as Error)?.message ??
          "The send failed.",
      ),
      200,
    );
    ctx.db.run("UPDATE gate_holds SET sending_at = NULL, error = ? WHERE id = ?", msg, h.id);
    unpin();
    // refused for good: no later press can do better, so the question closes and says why instead of waiting for ever
    const refused = (e as { error?: { code?: string; details?: { reason?: unknown } } } | null)?.error;
    const moved = goalMovedOn(h.capName, refused?.details?.reason);
    if (moved || gone || neverWorks(h.capName, refused?.code ?? "")) {
      const said = h.capName === "projects.members.set" && msg === ERROR_WORDS["permission.no_grant"]?.what ? NO_LONGER_LEADS : msg;
      const why = `${/[.!?]$/.test(said) ? said : `${said}.`} This question is closed.`;
      await closeAsked(ctx, h, why, moved ? "validation.precondition_failed" : "permission.no_grant");
    }
    await sameAsRead(ctx, h); // a file that moved under the send: say that, and show it as it is now
    throw e;
  } finally {
    unpin();
  }
  delete h.error;
  const kept = result === undefined || result === null ? undefined : JSON.stringify(result);
  // only a chat turn, or an agent that asked its person, waits for the answer, and a secret is never kept: vault.* calls resume the turn with "approved" only
  if (kept !== undefined && (h.threadId !== undefined || h.askedBy !== undefined) && !h.capName.startsWith("vault."))
    h.result = kept.length <= 100_000 ? forAsker(h.capName, result) : { truncated: true };
  settle(ctx, h, "approved", claims.by);
  addStepTargets(ctx, h);
  await cancelSchedules(ctx, h);
  saveHold(ctx.db, h);
  await noteLeaves(ctx, h, result);
  emitGate(ctx, "gate.approved", h, { by: claims.by, forPerson: claims.forPerson ?? undefined });
  await learnFromEdit(ctx, h);
  await resumeRun(ctx, h);
  return { result: mayHearResult(h, claims.by) ? (result ?? null) : null };
}

/**
 * Does whoever said yes get what the call returned? It ran as h.principal, with their reach: an export link, a key or a page of theirs is theirs alone, so anyone else hears only that it was done.
 * An agents act is the pressers to hear when the agent ran it for them. One more is for the presser by design: an invitation an agent asked for, whose link the agent never reads (forAsker).
 */
function mayHearResult(h: Hold, by: string): boolean {
  return h.principal.id === by || (h.principal.kind !== "person" && (h.actingFor === by || h.capName.startsWith("members.invites.")));
}

/** What the agent that asked is told of the answer. An invitation link lets whoever holds it join, and what an agent knows the whole chat can ask it for: only the person who pressed gets the link. */
function forAsker(cap: string, result: unknown): unknown {
  if (!cap.startsWith("members.invites.") || typeof result !== "object" || result === null || !("link" in result)) return result;
  const { link: _link, ...rest } = result;
  return { note: "The invitation is made. Its link is shown to only the person who allowed this, on the card in the chat. They send it on; you can not read it.", ...rest };
}

/** Mail the sending window or a set time keeps back has not gone yet: the card's task says when it leaves, so it never reads "Sent". */
async function noteLeaves(ctx: GateCtx, h: Hold, result: unknown): Promise<void> {
  const r = result as { status?: unknown; holdUntil?: unknown } | null | undefined;
  if (r?.status !== "queued" || typeof r.holdUntil !== "number" || r.holdUntil <= ctx.now()) return;
  try {
    await ctx.call("tasks.working_notes.set", { taskId: h.taskId, key: "gate.leaves_at", value: String(r.holdUntil) });
  } catch {
    // the send is already queued: a note that could not be written must not turn the yes into a failure
    ctx.log?.warn("gate.leaves_note_failed", { holdId: h.id });
  }
}

// ---- gate.deny ----

export async function deny(ctx: GateCtx, input: In): Promise<unknown> {
  const h = await linkedHold(ctx, input.holdId, input.taskId);
  if (h.state !== "held")
    raise(ctx, "validation.precondition_failed", h.endedWhy === undefined ? `This hold is ${h.state} already.` : `Not needed any more. ${h.endedWhy}`, {
      reason: "not_held",
      state: h.state,
    });
  if (h.sendingAt !== undefined)
    raise(ctx, "validation.precondition_failed", "This is being sent right now.", { reason: "sending" });
  const mode = input.mode === "drop" ? "drop" : "send_back";
  const note = typeof input.note === "string" && input.note.trim() ? input.note.trim() : undefined;
  settle(ctx, h, "denied", ctx.principal.id);
  await cancelSchedules(ctx, h);
  saveHold(ctx.db, h);
  // a send-back keeps the task for the requester's thread (tasks.act moves it); a drop closes it
  if (mode === "drop" && ctx.call) await ctx.call("tasks.withdraw", { taskId: h.taskId, note: note ?? "Dropped." });
  emitGate(ctx, "gate.denied", h, { by: ctx.principal.id, mode, note });
  // closed because the yes could not work: nobody turned the agent down, so there is nothing to learn
  if (ctx.callerCap !== "gate.release") await learnFromDenial(ctx, h, note);
  await resumeRun(ctx, h);
  return { ok: true };
}

/**
 * A person turned down what an agent was about to do and said why: memory keeps a lesson from it (memory.corrections.record, as the person), when their switch is on. A Deny without a word means not now:
 * one press once became a rule in every later chat (26 Dec 2026). A failing memory never holds the denial up.
 */
async function learnFromDenial(ctx: GateCtx, h: Hold, note: string | undefined): Promise<void> {
  // asked in a person's name (a Forum post): the act runs as them, and the agent that asked is the one to learn
  const agent = h.principal.kind === "agent" ? h.principal : h.askedBy;
  if (!ctx.call || agent?.kind !== "agent" || !note || ctx.principal.kind !== "person") return;
  try {
    await ctx.call("memory.corrections.record", {
      agentId: agent.id,
      how: "refuse",
      was: h.summary,
      note,
      ...(h.threadId ? { threadId: h.threadId } : {}),
      ref: h.id,
    });
  } catch {
    /* the denial stands; the lesson is a courtesy */
  }
}

/** A person changed a draft and sent it: memory keeps how they write (memory.corrections.record, as the person, when their switch is on). Once, at the send; a failing memory never holds the send up. */
async function learnFromEdit(ctx: GateCtx, h: Hold): Promise<void> {
  const first = (ctx.db.all("SELECT first_words FROM gate_holds WHERE id = ?", h.id) as { first_words: string | null }[])[0]?.first_words;
  if (typeof first !== "string") return;
  ctx.db.run("UPDATE gate_holds SET first_words = NULL WHERE id = ?", h.id);
  const agent = h.principal.kind === "agent" ? h.principal : h.askedBy;
  const sent = outwardOf(h.capName, h.input)?.body;
  if (!ctx.call || agent?.kind !== "agent" || !sent || ctx.principal.kind !== "person") return;
  try {
    await ctx.call("memory.corrections.record", { agentId: agent.id, how: "edit", was: first, now: sent, ...(h.threadId ? { threadId: h.threadId } : {}), ref: h.id });
  } catch {
    // it went; the lesson is a courtesy
    ctx.log?.warn("gate.edit_lesson_failed", { holdId: h.id });
  }
}

/** A hold closed by the system, for example when its requester left: the call is dropped and never sent. Used by rejectAllOf. */
export async function dropHold(ctx: GateCtx, h: Hold, note: string): Promise<void> {
  settle(ctx, h, "denied", ctx.principal.id);
  h.endedWhy = note;
  await cancelSchedules(ctx, h);
  saveHold(ctx.db, h);
  if (ctx.call) {
    try {
      await ctx.call("tasks.withdraw", { taskId: h.taskId, note });
    } catch {
      /* the task may be gone already */
    }
  }
  emitGate(ctx, "gate.denied", h, { by: ctx.principal.id, mode: "drop", note });
  await resumeRun(ctx, h);
}

// ---- gate.expire ----

const HOUR = 3_600_000;

/** Who the hold goes to when the first approver did not answer, for escalateTo 'role': the admins, and the owner when the admins already had it. */
function roleAbove(h: Hold): Assignee | null {
  if (h.approver.kind === "role" && h.approver.id === "rol_owner") return null;
  if (h.approver.kind === "role" && h.approver.id === "rol_admin") return { kind: "role", id: "rol_owner" };
  return { kind: "role", id: "rol_admin" };
}

export async function expire(ctx: GateCtx, input: In): Promise<unknown> {
  const h = getHold(ctx, input.holdId);
  // the server stopped while it ended this one: its timer runs again and does the rest
  if (h.state === "expired" && isTrustedService(ctx.principal)) return dropped(ctx, h);
  if (h.state !== "held")
    raise(ctx, "validation.precondition_failed", h.endedWhy === undefined ? `This hold is ${h.state} already.` : `Not needed any more. ${h.endedWhy}`, {
      reason: "not_held",
      state: h.state,
    });
  if (h.sendingAt !== undefined)
    raise(ctx, "validation.precondition_failed", "This is being sent right now.", { reason: "sending" });
  const now = ctx.now();
  if (h.expiresAt > now)
    raise(ctx, "validation.precondition_failed", "It is not due yet.", { reason: "not_due", expiresAt: h.expiresAt });

  if (await waitsWhileAway(ctx, h)) return { outcome: "away" };

  // 'escalate': once, to the delegate or the role above; nobody to pass it to means the act is dropped, never sent
  if (h.rule.onTimeout === "escalate" && h.escalatedAt === undefined && ctx.call) {
    let to: Assignee | undefined;
    try {
      if (h.rule.escalateTo === "role") {
        const role = roleAbove(h);
        if (role) {
          const r = (await ctx.call("tasks.assign", { taskId: h.taskId, slot: "approver", to: role })) as {
            task?: { approver?: Assignee };
          } | null;
          to = r?.task?.approver ?? role;
        }
      } else {
        const r = (await ctx.call("tasks.escalate", { taskId: h.taskId, reason: "timeout" })) as {
          task?: { approver?: Assignee };
        } | null;
        to = r?.task?.approver;
      }
    } catch {
      to = undefined;
    }
    if (to) {
      h.approver = to;
      h.escalatedAt = now;
      h.expiresAt = now + h.rule.afterHours * HOUR;
      if (ctx.schedule) {
        try {
          h.expireSchedule = await ctx.schedule(h.expiresAt, "gate.expire", { holdId: h.id });
        } catch {
          /* the sweep applies it */
        }
      }
      saveHold(ctx.db, h);
      emitGate(ctx, "gate.expired", h, { outcome: "escalated", escalatedTo: to.id });
      return { outcome: "escalated", escalatedTo: to.id };
    }
  }
  settle(ctx, h, "expired", "system");
  return dropped(ctx, h);
}

/** What follows once a hold ran out of time: its card closes, and who waits on it is told. Safe to do twice. */
async function dropped(ctx: GateCtx, h: Hold): Promise<unknown> {
  await cancelSchedules(ctx, h);
  saveHold(ctx.db, h);
  if (ctx.call) {
    try {
      await ctx.call("tasks.withdraw", { taskId: h.taskId, note: `Timed out: ${actOf(h.act).title} was not sent.` });
    } catch (e) {
      ctx.log?.warn("gate.expired_card_open", { holdId: h.id, taskId: h.taskId, error: e instanceof Error ? e.message : "unknown" });
    }
  }
  emitGate(ctx, "gate.expired", h, { outcome: "dropped" });
  await resumeRun(ctx, h);
  return { outcome: "dropped" };
}

/** Apply every timeout that is due. The scheduler calls gate.expire at each hold's time; this is the catch-up for a scheduler that was down or a timer that could not be set. */
export async function sweep(ctx: GateCtx): Promise<{ holdId: string; outcome: string }[]> {
  const out: { holdId: string; outcome: string }[] = [];
  for (const h of holdsWhere(
    ctx.db,
    "state = 'held' AND sending_at IS NULL AND expires_at <= ?",
    ctx.now(),
  ).reverse()) {
    try {
      const r = (await expire(ctx, { holdId: h.id })) as { outcome: string };
      out.push({ holdId: h.id, outcome: r.outcome });
    } catch (e) {
      out.push({
        holdId: h.id,
        outcome: `failed:${(e as { error?: { code?: string } })?.error?.code ?? "unexpected"}`,
      });
    }
  }
  return out;
}
