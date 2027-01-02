// Tasks state machine and the capabilities that change or read a task (ARCH 4.7, spec 2.8, 4.1, 4.2).
// `tasks.transition` is the only writer of the status field; `tasks.act` (handlers/act.ts) and the Gate reach the same applyMove. The table of 4.7 lives in planMove.
// Group and role slots: the pipeline authorizes the call at level use on the task, so holders pass; the first Take locks the task to one person (tasks.take).
import { isSetAside, SET_ASIDE } from "../../../lib/set-aside.ts";
import { REDRAWN } from "../shown.ts";
import { NOT_TOLD, ownCard, toldToSetAside } from "./told-aside.ts";
import { projectOfChat, type ChatScope } from "../../../lib/chat-project.ts";
import { together } from "../../../lib/together.ts";
import { NOT_BEHIND, QUESTION_WAITS, clearsItsCard, hiddenBehind, waitsForAnother } from "../../../lib/whose-list.ts";
import { isHostOwnService, isOwnPress, isPersonPress, isSystemCall, isTrustedService } from "../../../lib/trust.ts";
import {
  actionableSlot,
  actionableByMe,
  seated,
  takerOf,
  allTasks,
  clean,
  clearArchived,
  clearMoment,
  emitTask,
  ensurePrefix,
  findTask,
  namedTask,
  getTask,
  historyOf,
  holds,
  isOpen,
  isRequest,
  asksYes,
  listTasks,
  myWork,
  needsYou,
  newTaskId,
  noteWorker,
  openIndex,
  out,
  outFor,
  page,
  raise,
  readPolicy,
  sameAssignee,
  touch,
  touchAndTell,
  visibleTo,
  whoIs,
  whoOn,
  MOMENT_GRACE_MS, ASKED_IN, THREAD_ORIGIN } from "../projections.ts";
import { askTheirWay, keepsPerson, makersWork, ownWork } from "./own-work.ts";
import { addFailure, FAILURE_OF, isFailureNote } from "./failures.ts";
import { checkProof } from "./proof.ts";
import { REQUEST_NOTE } from "./resume.ts";
import { markReminder } from "./clock.ts";
import { namesFor } from "./card-names.ts";
import { withDue } from "./due-day.ts";
import { withKeysKept } from "./typed.ts";
import { chatToStayIn, keepRead, refuseClosedStep, refuseClosedTask, refuseHandover } from "./read-words.ts";
import { byId } from "./person-named.ts";
import { ensureThread, syncThread, unseat } from "./thread.ts";
import type { DoneWhenKind } from "../projections.ts";
import { AWAY, awayKey, awayUntil, isShared, withoutAway } from "../own-away.ts";
import { guardPromotion, knowsWords, promotionOf } from "../request-words.ts";
import type {
  ActionDef,
  Assignee,
  Block,
  ListFilter,
  Policy,
  Section,
  Slot,
  Task,
  TaskKind,
  TaskSource,
  TaskState,
  TasksCtx,
  Who,
} from "../projections.ts";
import { TERMS } from "../../../lib/words/terms.ts";

// ---- kinds (mirror of manifests/tasks.ts taskKinds; the manifest is frozen, ruling 9) ----

export const INITIAL_STATE: Record<TaskKind, TaskState> = {
  work: "todo",
  approve: "awaiting_approval",
  review: "in_review",
  answer: "todo",
  unblock: "todo",
  signature: "doing",
};
export const KIND_ACTIONS: Record<TaskKind, ActionDef[]> = {
  work: [],
  approve: [
    { key: "approve", label: TERMS.allow.screen, note: "optional" },
    { key: "reject", label: TERMS.deny.screen, note: "required" },
  ],
  review: [
    { key: "approve", label: TERMS.workYes.screen, note: "optional" },
    { key: "send_back", label: TERMS.workNo.screen, note: "required" },
  ],
  answer: [
    { key: "answer", label: "Answer", note: "optional" },
    { key: "dismiss", label: TERMS.later.screen, note: "optional" },
  ],
  unblock: [
    { key: "resolved", label: TERMS.helpYes.screen, note: "optional" },
    { key: "cannot", label: TERMS.helpNo.screen, note: "required" },
  ],
  signature: [],
};

// ---- the 4.7 table ----

export type MoveAction =
  | "start"
  | "submit"
  | "approve_review"
  | "send_back"
  | "approve"
  | "reject"
  | "cancel"
  | "reopen";
type Actor = Slot | "creator" | "responsible";
export interface Move {
  action: MoveAction;
  to: TaskState;
  actors: readonly Actor[];
  noteRequired: boolean;
}
export type Plan = { ok: true; move: Move } | { ok: false; why: string };

const mv = (action: MoveAction, to: TaskState, actors: readonly Actor[], noteRequired = false): Plan => ({
  ok: true,
  move: { action, to, actors, noteRequired },
});
const no = (why: string): Plan => ({ ok: false, why });

/** Where does "submit" lead for this task: In review when it has a reviewer, else Awaiting approval when it has an approver, else Done. */
export function submitTarget(t: Pick<Task, "reviewer" | "approver">): TaskState {
  return t.reviewer ? "in_review" : t.approver ? "awaiting_approval" : "done";
}
/** Where does approving a review lead: Awaiting approval when there is an approver, else Done. */
export function afterReview(t: Pick<Task, "approver">): TaskState {
  return t.approver ? "awaiting_approval" : "done";
}

export function planMove(t: Pick<Task, "state" | "reviewer" | "approver">, to: TaskState): Plan {
  const from = t.state;
  if (from === to) return no(`The task is already ${label(to)}.`);
  if (to === "canceled")
    return isOpen(from)
      ? mv("cancel", "canceled", ["assigned", "reviewer", "approver", "creator", "responsible"])
      : no("A finished task cannot be canceled.");
  if (!isOpen(from))
    return to === "todo"
      ? mv("reopen", "todo", ["assigned", "creator"])
      : no(`A ${label(from)} task can only be reopened.`);
  switch (from) {
    case "todo":
    case "doing": {
      if (to === "doing")
        return from === "todo" ? mv("start", "doing", ["assigned"]) : no("The task is already being worked on.");
      if (to === "todo") return no("A started task cannot go back to To do.");
      if (to === submitTarget(t)) return mv("submit", to, ["assigned"]);
      if (to === "in_review") return no("The task has no reviewer.");
      if (to === "awaiting_approval")
        return t.reviewer ? no("The reviewer comes before the approver.") : no("The task has no approver.");
      return no(
        t.reviewer || t.approver
          ? "The task needs its review and approval before it is Done."
          : "That move is not allowed.",
      );
    }
    case "in_review": {
      if (to === "doing") return mv("send_back", "doing", ["reviewer"], true);
      if (to === afterReview(t)) return mv("approve_review", to, ["reviewer"]);
      return no("A task in review is approved, sent back or canceled.");
    }
    case "awaiting_approval": {
      if (to === "done") return mv("approve", "done", ["approver"]);
      if (to === "doing") return mv("reject", "doing", ["approver"], true);
      return no("A task awaiting approval is approved, sent back or canceled.");
    }
    default:
      return no("That move is not allowed.");
  }
}

const LABELS: Record<TaskState, string> = {
  todo: "To do",
  doing: "Doing",
  in_review: "In review",
  awaiting_approval: "Awaiting approval",
  done: "Done",
  canceled: "Canceled",
};
export const label = (s: TaskState): string => LABELS[s];

function mayAct(ctx: TasksCtx, t: Task, move: Move, who: Who): boolean {
  if (isTrustedService(who)) return true;
  const me = (id: string | undefined): boolean => id !== undefined && (id === who.id || id === who.actingFor);
  return move.actors.some((a) =>
    a === "creator" ? me(t.createdBy) : a === "responsible" ? me(t.responsible) : holds(ctx, t, a, who),
  );
}

const isAgentLike = (k: string): boolean => k === "agent" || k === "automation";

export interface Applied {
  task: Task;
  move: Move;
  from: TaskState;
  /** a group or role request closed by this call: the first action wins and others see "handled by" */ handled: boolean;
  /** a group or role task the caller started or handed in without a Take: it is theirs now */ took: boolean;
}
export interface Checked {
  move: Move;
  note: string | undefined;
}

/** Before checkMove, wherever a call can approve: a helper does not approve the work of the agent that made it. It reads the agents, so it stands apart from checkMove, which reads only the task. */
export async function checkMaker(ctx: TasksCtx, t: Task, to: TaskState): Promise<void> {
  const plan = planMove(t, to);
  if (!plan.ok || (plan.move.action !== "approve" && plan.move.action !== "approve_review")) return;
  if (readPolicy(ctx.db).allowSelfReview) return;
  const why = await makersWork(ctx, t);
  if (why !== null) raise(ctx, "validation.precondition_failed", why, { reason: "self_review" });
}

/** Check a move against the table of 4.7: the state, the actor, the note, the review-loop limit and the self-review and human-approver policies. Writes nothing,
 *  so tasks.act can check first, release a held act, and only then commit. */
export function checkMove(
  ctx: TasksCtx,
  t: Task,
  to: TaskState,
  o: { note?: string | undefined; expectedFrom?: TaskState | undefined; takenBack?: boolean } = {},
  policy: Policy = readPolicy(ctx.db),
): Checked {
  const who = whoOn(ctx, t, "act");
  if (o.expectedFrom !== undefined && o.expectedFrom !== t.state)
    raise(ctx, "validation.precondition_failed", `The task is ${label(t.state)} now, not ${label(o.expectedFrom)}.`, {
      reason: "stale_state",
      state: t.state,
    });
  const plan = planMove(t, to);
  if (!plan.ok)
    raise(ctx, "validation.precondition_failed", plan.why, { reason: "illegal_transition", from: t.state, to });
  const move = plan.move;
  // a task an agent holds that waits for a person's yes (nobody asked for it: an Automation's step) is started by a person who may change it, and that person becomes the one it acts for
  const startsWaiting =
    move.action === "start" &&
    t.workingNotes[BATON_WAITING] !== undefined &&
    ctx.principal.kind === "person" &&
    mayEdit(ctx, t);
  if (!startsWaiting && o.takenBack !== true && !mayAct(ctx, t, move, who))
    raise(
      ctx,
      "validation.precondition_failed",
      ctx.principal.kind === "agent"
        ? "This step belongs to someone else. An agent can do it only for the person it is assigned to, when that person is the one asking."
        : "Only the person this step belongs to can do that.",
      { reason: "wrong_actor", action: move.action },
    );
  const note = o.note?.trim();
  if (move.noteRequired && !note)
    raise(ctx, "validation.precondition_failed", "Add a note so the sender knows what to change.", {
      reason: "note_required",
      action: move.action,
    });
  const judging =
    move.action === "approve_review" ||
    move.action === "approve" ||
    move.action === "send_back" ||
    move.action === "reject";
  if (judging && !isTrustedService(who)) {
    // the person whose seat it is said yes on the card: the decision is theirs, the agent only carries it out
    const seat = actionableSlot(t.state);
    const named = seat ? t[seat] : undefined;
    const personSaidYes =
      ctx.approvedBy !== undefined &&
      named?.kind === "person" &&
      named.id === ctx.approvedBy &&
      !(t.assigned.kind === "person" && t.assigned.id === ctx.approvedBy);
    if (
      !personSaidYes &&
      t.kind === "work" &&
      !policy.allowSelfReview &&
      holds(ctx, t, "assigned", who) &&
      (t.assigned.kind === "person" || t.assigned.kind === "agent")
    ) {
      raise(ctx, "validation.precondition_failed", "You cannot review or approve your own work.", {
        reason: "self_review",
      });
    }
    const own =
      !policy.allowSelfReview && (move.action === "approve" || move.action === "approve_review")
        ? ownWork(ctx, t)
        : null;
    if (own !== null) raise(ctx, "validation.precondition_failed", own, { reason: "self_review" });
    if (
      (move.action === "approve" || move.action === "approve_review") &&
      policy.requireHumanApprover &&
      !personSaidYes &&
      ctx.principal.kind !== "person"
    ) {
      raise(ctx, "validation.precondition_failed", "This Space needs a person to approve.", {
        reason: "human_approver_required",
      });
    }
    // the Gate asks before a call like this runs (authority-whens.ts, decidesForAnother). A move by hand, or a task handed in while the Gate was looking, comes here without having been asked
    if (!mayDecideByMove(ctx) && !(named?.kind === ctx.principal.kind && named.id === ctx.principal.id))
      raise(
        ctx,
        "validation.precondition_failed",
        askTheirWay(t),
        { reason: "use_act" },
      );
  }
  // a question asked of one person is answered, or cancelled, by their own press: not another member's, and not an agent's in their name
  if (to === "done" || to === "canceled") guardOwnAnswer(ctx, t);
  // the goal's budget card (the budget door made it): pressing Done raises that goal's budget, so only the person it is assigned to, in their own name, may press it. An agent, a service and another member may not,
  // even an agent acting for the owner: raising a spend cap is money, and goals.update holds it for an agent. Nor does anyone else open a card again that they said No to
  const undoesNo = t.state === "canceled";
  if ((to === "done" || undoesNo) && t.workingNotes["goal.raise_to"] !== undefined && !isTrustedService(who)) {
    const owner = t.assigned.kind === "person" ? t.assigned.id : undefined;
    // the owner's own press in the app (not a program or the server in their name), or a call the owner approved when the Gate held it (an agent acting for the owner asked; the owner said yes)
    const ownPress = isOwnPress(ctx) && ctx.principal.id === owner;
    if (!ownPress && (owner === undefined || ctx.approvedBy !== owner))
      raise(ctx, "validation.precondition_failed", undoesNo ? "Only the goal's owner can open this again." : "Only the goal's owner can raise its budget.", { reason: "budget_owner_only" });
  }
  guardLimitPress(ctx, t);
  // the question that turns an agent's tools on (agents.turn_on): it gives an agent more, so only the person it is assigned to may press Done, in their own name
  if (to === "done" && t.workingNotes["agents.turn_on"] !== undefined && !isTrustedService(who)) {
    const owner = t.assigned.kind === "person" ? t.assigned.id : undefined;
    if (!(ctx.principal.kind === "person" && ctx.actingFor === undefined && ctx.principal.id === owner) && (owner === undefined || ctx.approvedBy !== owner))
      raise(ctx, "validation.precondition_failed", "Only the agents' owner can turn their tools on.", { reason: "tools_owner_only" });
  }
  if (move.action === "send_back" && isAgentLike(ctx.principal.kind) && t.reviewLoops >= policy.reviewLoopLimit) {
    raise(
      ctx,
      "validation.precondition_failed",
      `Work was sent back ${t.reviewLoops} times already. A person decides now.`,
      { reason: "review_loop_limit", limit: policy.reviewLoopLimit },
    );
  }
  return { move, note };
}

/** Write a checked move and emit its events. */
export function commitMove(ctx: TasksCtx, t: Task, to: TaskState, c: Checked): Applied {
  const { move, note } = c;
  const from = t.state;
  const slot =
    from === "todo" || from === "doing"
      ? "assigned"
      : from === "in_review"
        ? "reviewer"
        : from === "awaiting_approval"
          ? "approver"
          : null;
  const addressed = slot ? t[slot] : undefined;
  t.state = to;
  // work for a role or for a person can be done by an agent too
  if (t.kind === "work" && slot === "assigned" && move.action !== "cancel" && isAgentLike(ctx.principal.kind)) noteWorker(ctx.db, t.id, ctx.principal.id);
  if (move.action === "send_back") t.reviewLoops += 1;
  if (move.action === "reopen") {
    t.reviewLoops = 0;
    delete t.takenBy;
    delete t.takenAt;
    delete t.handledBy;
    delete t.handledAt;
  }
  // a group or role task started or handed in by one of its members is theirs, as a Take would make it: the others see who has it
  if (move.action === "start") stampStarter(ctx, t);
  let took = false;
  if (
    t.kind === "work" &&
    (move.action === "start" || move.action === "submit") &&
    (t.assigned.kind === "group" || t.assigned.kind === "role") &&
    t.takenBy === undefined &&
    !isTrustedService(whoIs(ctx))
  ) {
    t.takenBy = ctx.actingFor ?? ctx.principal.id;
    t.takenAt = ctx.now();
    took = true;
  }
  // a task that moves is not put away any more: the archive mark comes off with the move (a closed task is under Done, an open one is back on its lists)
  // a moved task matters, so it is not asked about or put away for the moment it already passed a minute later (Put back does the same)
  if (
    t.archived !== undefined &&
    (t.archived.code === "passed" || t.archived.code === "quiet" || t.archived.code === "asked")
  )
    clearMoment(ctx.db, t);
  clearArchived(ctx.db, t);
  ctx.db.run("DELETE FROM tasks_ask WHERE task_id = ? AND kept_until IS NULL", t.id); // a kept task keeps its 90 days
  let handled = false;
  if (!isOpen(to)) {
    delete t.snoozedUntil;
    if (addressed && (addressed.kind === "group" || addressed.kind === "role") && isRequest(t.kind)) {
      t.handledBy = ctx.principal.id;
      t.handledAt = ctx.now();
      handled = true;
    }
  }
  together(ctx, () => {
    touch(ctx, ctx.db, t);

    const by = ctx.principal.id;
    const hist = (type: string): { type: string; by: string; note?: string } => clean({ type, by, note });
    const movedBy = {
      id: ctx.principal.id,
      kind: ctx.principal.kind,
      ...(ctx.actingFor !== undefined ? { actingFor: ctx.actingFor } : {}),
      ...(ctx.approvedBy !== undefined ? { approvedBy: ctx.approvedBy } : {}),
    };
    emitTask(ctx, ctx.db, "task.transitioned", t, { kind: t.kind, from, to, note, movedBy }, hist(`transitioned:${to}`));
    if (to === "done")
      emitTask(
        ctx,
        ctx.db,
        "task.completed",
        t,
        { kind: t.kind, recordId: t.recordId, source: t.source, movedBy },
        hist("completed"),
      );
    if (move.action === "send_back")
      emitTask(ctx, ctx.db, "task.sent_back", t, { by, note: note ?? "", reviewLoops: t.reviewLoops }, hist("sent_back"));
    if (move.action === "reject") emitTask(ctx, ctx.db, "task.rejected", t, { by, note: note ?? "" }, hist("rejected"));
    if (move.action === "approve" || move.action === "approve_review")
      emitTask(ctx, ctx.db, "task.approved", t, { kind: t.kind, by, forPerson: ctx.actingFor }, hist("approved"));
    // the baton of a work task reached its next holder: they are asked, the same way a request asks (Needs you, a notification naming the task)
    const next = t.kind === "work" ? batonNext(t, move.action) : undefined;
    if (next)
      emitTask(
        ctx,
        ctx.db,
        "task.requested",
        t,
        { kind: t.kind, title: t.title, assigned: next.to, step: next.step, by },
        { type: "requested", by },
      );
  });
  return { task: t, move, from, handled, took };
}

/** Who a move of a work task hands the baton to, and for what: the reviewer, the approver, or the doer the work went back to. */
function batonNext(t: Task, action: MoveAction): { to: Assignee; step: "work" | "review" | "approval" } | undefined {
  if (t.state === "in_review" && t.reviewer) return { to: t.reviewer, step: "review" };
  if (t.state === "awaiting_approval" && t.approver) return { to: t.approver, step: "approval" };
  if (t.state === "doing" && (action === "send_back" || action === "reject")) return { to: t.assigned, step: "work" };
  return undefined;
}

/**
 * May the caller change this task (its fields, its people, its links)? Someone on it: a slot they hold by id or took, a group or role slot the kernel lets them use, its creator, the person
 * responsible for its agent; or anyone the kernel grants manage on it (an admin). The server itself always may. The pipeline checks the grant first; this is the task's own word.
 */
export function mayEdit(ctx: TasksCtx, t: Task): boolean {
  const who = whoOn(ctx, t, "act");
  if (isTrustedService(who)) return true;
  const me = (id: string | undefined): boolean => id !== undefined && (id === who.id || id === who.actingFor);
  // the server makes a held act in the name of the Space's owner: that gives the owner no right on it. The Gate would not follow a change by them, and then nobody could answer it
  const made = t.source?.kind === "gate" ? undefined : t.createdBy;
  if (me(made) || me(t.responsible) || me(t.takenBy)) return true;
  const can = (level: string): boolean =>
    !!ctx.authorize && ctx.authorize({ perm: null, level }, { type: "task", id: t.id }).effect === "allow";
  for (const a of [t.assigned, t.reviewer, t.approver]) {
    if (!a) continue;
    if (a.kind === "group" || a.kind === "role") {
      const answers = ctx.principal.kind !== "agent" || (t.kind === "work" && a === t.assigned);
      if (answers && takerOf(t) === undefined && seated(ctx, t, a, who) && can("use")) return true;
    } else if (me(a.id)) return true;
  }
  // the kernel's word alone is enough only at manage (an admin, the task's own manager): a Space-wide edit grant does not put a member on someone else's task
  return can("manage");
}
function mustEdit(ctx: TasksCtx, t: Task, what: string): void {
  if (!mayEdit(ctx, t))
    raise(ctx, "validation.precondition_failed", `Only someone on this task can ${what}.`, { reason: "wrong_actor" });
}

export function applyMove(
  ctx: TasksCtx,
  t: Task,
  to: TaskState,
  o: { note?: string | undefined; expectedFrom?: TaskState | undefined } = {},
  policy: Policy = readPolicy(ctx.db),
): Applied {
  return commitMove(ctx, t, to, checkMove(ctx, t, to, o, policy));
}

// ---- helpers shared by the capabilities ----

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const asAssignee = (v: unknown): Assignee => v as Assignee;
const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;

/** The project a caller names in the fields. Spaces around an id point at no project, and what is judged must be what is stored: refused, never trimmed. */
function projectNamed(ctx: TasksCtx, fields: Record<string, unknown>): unknown {
  const id = fields["project"];
  if (typeof id === "string" && id !== id.trim()) raise(ctx, "validation.bad_input", "A project id has no spaces around it.", { field: "fields.project" });
  return id;
}

function checkAssignee(ctx: TasksCtx, a: Assignee | undefined, what: string): void {
  if (a && !nonEmpty(a.id))
    raise(ctx, "validation.precondition_failed", `The ${what} needs an id.`, { reason: "bad_assignee" });
}

/** An outside agent runs on its owner's machine on its owner's access: only that person gives it work. A teammate's task is refused here, in words, instead of sitting with nobody on it. */
export async function checkOutside(ctx: TasksCtx, who: ReadonlyArray<Assignee | undefined>): Promise<void> {
  for (const a of who) {
    if (a?.kind !== "agent" || !ctx.call) continue;
    // an agent the caller may not know of (one that does not exist, or one a private chat made that they cannot read) is not given work: the same answer for both. Only "not found" refuses;
    // a permission refusal from agents.get (reading settings is not giving work) does not. Asked first: the words about an outside agent would say that it exists
    const known = await ctx.call("agents.get", { agentId: a.id }).then(
      () => true,
      (e: unknown) =>
        String(
          (e as { error?: { code?: string }; code?: string })?.error?.code ?? (e as { code?: string })?.code ?? "",
        ) !== "validation.not_found",
    );
    if (!known) raise(ctx, "validation.not_found", "That agent does not exist.", { agentId: a.id });
    const r = (await ctx.call("agents.outside.usable", { agentId: a.id }).catch(() => null)) as {
      usable?: boolean;
    } | null;
    if (r?.usable === false)
      raise(
        ctx,
        "validation.precondition_failed",
        "Only the person who connected this outside agent can give it work.",
        { reason: "outside_agent" },
      );
  }
}

export function checkSlots(
  ctx: TasksCtx,
  kind: TaskKind,
  s: { assigned: Assignee; reviewer?: Assignee | undefined; approver?: Assignee | undefined },
  policy: Policy,
): void {
  checkAssignee(ctx, s.assigned, "assignee");
  checkAssignee(ctx, s.reviewer, "reviewer");
  checkAssignee(ctx, s.approver, "approver");
  if (
    kind === "work" &&
    !policy.allowSelfReview &&
    (sameAssignee(s.reviewer, s.assigned) || sameAssignee(s.approver, s.assigned))
  ) {
    raise(ctx, "validation.precondition_failed", "The reviewer and the approver cannot be the person doing the work.", {
      reason: "self_review",
    });
  }
  if (s.approver && policy.requireHumanApprover && (s.approver.kind === "agent" || s.approver.kind === "automation")) {
    raise(ctx, "validation.precondition_failed", "This Space needs a person to approve.", {
      reason: "human_approver_required",
    });
  }
}

/** The person responsible for an agent: its owner, so a stuck or unanswered agent task has someone to land on. */
export async function responsibleFor(ctx: TasksCtx, a: Assignee): Promise<string | undefined> {
  if (a.kind !== "agent" || !ctx.call) return undefined;
  try {
    const r = (await ctx.call("access.principals.get", { principal: { kind: "agent", id: a.id } })) as {
      principal?: { owner?: unknown };
    } | null;
    const owner = r?.principal?.owner;
    return typeof owner === "string" && owner.length > 0 ? owner : undefined;
  } catch {
    return undefined;
  }
}

function holderOf(t: Pick<Task, "kind" | "assigned" | "reviewer" | "approver">): Assignee {
  return t.kind === "approve" && t.approver ? t.approver : t.kind === "review" && t.reviewer ? t.reviewer : t.assigned;
}

function reachable(db: TasksCtx["db"], from: string, target: string, seen = new Set<string>()): boolean {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const t = findTask(db, from);
  return !!t && t.dependsOn.some((d) => reachable(db, d, target, seen));
}

// ---- capabilities ----

const MAX_START_NOTES = 20;
const MAX_NOTE_CHARS = 50_000;

export async function create(ctx: TasksCtx, asked: In): Promise<unknown> {
  const input: In = await withDue(ctx, asked);
  const policy = readPolicy(ctx.db);
  const kind: TaskKind = input.kind ?? "work";
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) raise(ctx, "validation.precondition_failed", "A task needs a title.", { reason: "title_required" });
  const named = await byId(ctx, { assigned: asAssignee(input.assigned), reviewer: input.reviewer as Assignee | undefined, approver: input.approver as Assignee | undefined });
  const { assigned } = named;
  let { reviewer, approver } = named;
  // an Approve request is addressed to its approver and a Review request to its reviewer; the Gate puts the resolved approver in the slot
  if (kind === "approve" && !approver) approver = assigned;
  if (kind === "review" && !reviewer) reviewer = assigned;
  checkSlots(ctx, kind, { assigned, reviewer, approver }, policy);
  const reminded = input.remind === true ? remindedPerson(ctx, assigned, input.due) : undefined;
  const resp = await responsibleFor(ctx, assigned);
  await checkOutside(ctx, [assigned, reviewer, approver]);
  await refuseClosedTask(ctx, [assigned, reviewer, approver], input);
  await refuseClosedStep(ctx, [assigned, reviewer, approver], input);
  const stayIn = await chatToStayIn(ctx, input);
  // a key typed into the new task's words goes to the person's Vault before any of them is written (a held act keeps the Gate's words as they will be sent)
  if (!ctx.callerCap?.startsWith("gate.")) {
    const safe = await withKeysKept(ctx, input, ["title", "summary", "why", "notes", "blocks", "actions", "labels", "fields"]);
    if (safe) return create(ctx, { ...asked, ...safe });
  }

  const known = new Set(KIND_ACTIONS[kind].map((a) => a.key));
  const actions: ActionDef[] = (input.actions as ActionDef[] | undefined) ?? KIND_ACTIONS[kind].map((a) => ({ ...a }));
  for (const a of actions)
    if (!known.has(a.key))
      raise(ctx, "validation.precondition_failed", `A ${kind} task has no action called ${a.key}.`, {
        reason: "unknown_action",
        action: a.key,
      });

  const dependsOn: string[] = [...new Set<string>(input.dependsOn ?? [])];
  for (const d of dependsOn)
    if (!namedTask(ctx, d))
      raise(ctx, "validation.precondition_failed", "A task it waits on does not exist.", {
        reason: "dependency_missing",
        taskId: d,
      });
  if (input.parentTaskId !== undefined && !namedTask(ctx, input.parentTaskId))
    raise(ctx, "validation.precondition_failed", "The parent task does not exist.", {
      reason: "parent_missing",
      taskId: input.parentTaskId,
    });
  if (kind === "unblock") checkHides(ctx, input.parentTaskId);

  const failureOf = ctx.callerModule === "runs" ? (input.notes as Record<string, unknown> | undefined)?.[FAILURE_OF] : undefined;
  if (typeof failureOf === "string" && input.source) {
    const known = addFailure(ctx, failureOf, (input.source as TaskSource).id, String(input.summary ?? ""), input.assigned as { kind: string; id?: string });
    if (known) return { task: out(ctx, known) };
  }

  await ensurePrefix(ctx);
  const now = ctx.now();
  const t: Task = {
    id: newTaskId(),
    kind,
    title,
    state: INITIAL_STATE[kind],
    blocks: (input.blocks as Block[] | undefined) ?? [],
    actions,
    assigned,
    fileIds: [...new Set<string>(input.fileIds ?? [])],
    dependsOn,
    followers: [],
    workingNotes: {},
    reviewLoops: 0,
    labels: [...new Set<string>(input.labels ?? [])],
    fields: (input.fields as Record<string, unknown> | undefined) ?? {},
    createdBy: ctx.principal.id,
    createdAt: now,
    updatedAt: now,
    version: 0,
  };
  // the person an agent made it for, from the session and never from the input (empty for a turn for nobody)
  if (ctx.principal.kind === "agent" && isPersonId(ctx.actingFor)) t.createdFor = ctx.actingFor;
  if (nonEmpty(input.summary)) t.summary = input.summary;
  if (nonEmpty(input.why)) t.why = input.why;
  if (reviewer) t.reviewer = reviewer;
  if (approver) t.approver = approver;
  if (input.due !== undefined) t.due = input.due;
  if (input.effort !== undefined) t.effort = input.effort;
  if (input.priority !== undefined) t.priority = input.priority;
  if (input.start !== undefined) t.start = input.start;
  if (input.recur !== undefined) t.recur = input.recur;
  if (input.recordId !== undefined) t.recordId = input.recordId;
  // fields.project names the project record a task belongs to: it links the task exactly as tasks.links.add does (the project's plan reads the link, never the field). Before, the value was only stored and the task sat outside the project.
  const inProject = projectNamed(ctx, t.fields);
  if (typeof inProject === "string" && inProject !== "") {
    if (t.recordId === undefined) t.recordId = inProject;
    else if (t.recordId !== inProject)
      raise(
        ctx,
        "validation.precondition_failed",
        "A task belongs to one record: recordId and fields.project name different ones.",
        {
          reason: "project_conflict",
        },
      );
  }
  // a task that says it is the Gate's is the Gate's: made by the Gate (a nested call from a gate capability, which the pipeline sets and a caller cannot) or by the server. Anyone else naming a gate source would
  // dress their own task in the Gate's card, so it is refused.
  if ((input.source as { kind?: string } | undefined)?.kind === "gate" && !mayMakeGateTask(ctx))
    raise(ctx, "validation.field_locked", "Only the Gate makes a held act.", { field: "source" });
  if (input.source) t.source = input.source as TaskSource;
  // the same for a request to remember something: Allow on its card is a yes to the request it names, so only memory makes one
  if (promotionOf(t) !== undefined && ctx.callerModule !== "memory" && !isTrustedService(ctx.principal))
    raise(ctx, "validation.field_locked", "Only memory makes a request to remember something.", { field: "source" });
  if (input.parentTaskId !== undefined) t.parentTaskId = input.parentTaskId;
  if (input.expiresAt !== undefined) t.expiresAt = input.expiresAt;
  // the moment it stops mattering: what the caller said; an agent that said nothing gets one (due plus a day, else 14 days), so nothing an agent opens lives forever
  if (typeof input.doneWhen === "string" && input.doneWhen !== "") {
    // "kind:name", for example "vault_item:Hosting key"
    const at = input.doneWhen.indexOf(":");
    const kind = input.doneWhen.slice(0, at),
      key = input.doneWhen.slice(at + 1);
    await checkProof(ctx, t, kind, key);
    t.doneWhen = { kind: kind as DoneWhenKind, key: key.trim().toLowerCase() };
  }
  if (input.relevantUntil !== undefined) t.relevantUntil = input.relevantUntil;
  else if (ctx.principal.kind === "agent") {
    t.momentStated = false;
    t.relevantUntil = t.due !== undefined ? t.due + MOMENT_GRACE_MS : now + 14 * 86_400_000;
  }
  // a note the engine writes about a question it asked on its own is the engine's alone: any other caller is refused, not quietly ignored
  if (input.notes && typeof input.notes === "object")
    for (const k of Object.keys(input.notes as Record<string, unknown>))
      if (k.startsWith("engine.checkpoint.") && !isHostOwnService(ctx.principal))
        raise(ctx, "validation.field_locked", "That note belongs to the engine.", { field: k });
      else if (k === LIMIT_NOTE) guardLimitNote(ctx, k);
  if (input.notes && typeof input.notes === "object") {
    // notes the task starts with: a brief, a checklist, a schema. The two reserved keys belong to a held act and are never taken from here.
    // A held act's chat and person-only mark come with it, so it is never listed without them. Only the Gate says them, never the input of an act a yes released.
    const gateMarks = t.source?.kind === "gate" && mayMakeGateTask(ctx) && ctx.callerCap !== "gate.release";
    const notes: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.notes as Record<string, unknown>).slice(0, MAX_START_NOTES))
      if (
        !(k in RESERVED_NOTES) &&
        (!isFailureNote(k) || ctx.callerModule === "runs") &&
        (!k.startsWith("gate.") || (gateMarks && (k === ASKED_IN || (k === "gate.person_only" && v === "1") || (k === "gate.asked_by" && typeof v === "string" && v.startsWith("agt_"))))) &&
        !holdsTheAnswer(kind, k) &&
        k !== ASKED_NOTE &&
        k !== REQUEST_NOTE &&
        k !== THREAD_ORIGIN &&
        (!k.startsWith("chat.") || ctx.callerModule === "chat") &&
        // whose job a task was made for decides who may open it: only the two places that give jobs say it
        (!k.startsWith("job.") || ctx.callerModule === "chat" || ctx.callerModule === "engine") &&
        (!k.startsWith("goal.") || mayWriteGoalNote(ctx)) &&
        (!k.startsWith("engine.checkpoint.") || isHostOwnService(ctx.principal)) &&
        typeof v === "string" &&
        (k !== BATON_OWNER || mayNameBatonOwner(ctx, v)) &&
        (k !== BATON_WAITING || isTrustedService(ctx.principal)) &&
        k !== BATON_ACTING_FOR &&
        !k.startsWith(AWAY) &&
        (!k.startsWith(AUTOMATION_NOTES) || ctx.principal.kind === "service")
      )
        notes[k] = v.slice(0, MAX_NOTE_CHARS);
    t.workingNotes = notes;
  }
  // an agent's task records the person the agent was acting for when it made it, from the session and never from the input: the turns this task wakes act for that person (lead 12 Nov)
  if (ctx.principal.kind === "agent" && isPersonId(ctx.actingFor))
    t.workingNotes = { ...t.workingNotes, [BATON_ACTING_FOR]: ctx.actingFor };
  // a chat or run that one of our own modules names closes the task already, and what the Gate holds stays the Gate's; what an agent names does not count, also when it is made by the yes on the agent's card
  const placed = t.source?.kind === "gate" || (ctx.callerModule !== undefined && ctx.yesToWords === undefined && (t.source?.kind === "chat" || t.source?.kind === "run"));
  // a request that came from a chat lives in that chat: its feed is the conversation that asked, never a second thread beside it
  if (isRequest(kind) && t.source?.kind === "chat") t.threadId = stayIn !== null && !placed ? stayIn : t.source.id;
  else if (ctx.call) await ensureThread(ctx, t, ctx.thread);
  if (t.threadId === undefined && ctx.thread) t.threadId = ctx.thread;
  if (resp !== undefined) t.responsible = resp;
  if (stayIn !== null && !placed) {
    // the card of a request closes when the request is decided, so it still says which one it is
    if (ctx.callerModule !== undefined && t.source?.kind === "manual" && t.source.id) t.workingNotes = { ...t.workingNotes, [REQUEST_NOTE]: t.source.id };
    t.source = { kind: "chat", id: stayIn };
  }
  await saveWord(ctx, t, true);
  together(ctx, () => {
    keepRead(ctx, t.id);
    touch(ctx, ctx.db, t);
    if (reminded !== undefined) markReminder(ctx, t.id, reminded);

    const by = ctx.principal.id;
    emitTask(
      ctx,
      ctx.db,
      "task.created",
      t,
      { kind, title, assigned, recordId: t.recordId, source: t.source },
      { type: "created", by },
    );
    if (isRequest(kind))
      emitTask(
        ctx,
        ctx.db,
        "task.requested",
        t,
        { kind, title, assigned: holderOf(t), expiresAt: t.expiresAt },
        { type: "requested", by },
      );
    emitTask(
      ctx,
      ctx.db,
      "task.assigned",
      t,
      { slot: "assigned", to: assigned, from: null, title, by },
      { type: "assigned", by },
    );
    if (input.reviewer)
      emitTask(
        ctx,
        ctx.db,
        "task.assigned",
        t,
        { slot: "reviewer", to: reviewer, from: null, title, by },
        { type: "assigned", by },
      );
    if (input.approver)
      emitTask(
        ctx,
        ctx.db,
        "task.assigned",
        t,
        { slot: "approver", to: approver, from: null, title, by },
        { type: "assigned", by },
      );
  });
  const also = alreadyOnIt(ctx, t);
  return { task: out(ctx, t), ...(also ? { also } : {}) };
}

/**
 * An agent that starts work on a record is told who else already has open work there, so it says so and leaves their part alone (ask 630).
 * It tells and does not stop: two people often have real work on one lead. Only tasks the caller may read are named.
 */
function alreadyOnIt(ctx: TasksCtx, t: Task): { note: string; tasks: { key?: string; title: string; assigned: Assignee; state: TaskState }[] } | null {
  if (ctx.principal.kind !== "agent" || !t.recordId) return null;
  const mine = new Set([t.assigned.id, ctx.principal.id]);
  const others = allTasks(ctx.db, "c.record_id = ?", t.recordId).filter(
    (x) => x.id !== t.id && isOpen(x.state) && !!x.assigned && !mine.has(x.assigned.id) && visibleTo(ctx, x),
  );
  if (!others.length) return null;
  return {
    note: "Someone else already has open work on this record. Before you act on it or write to anyone about it, say who has it and leave their part to them.",
    tasks: others.slice(0, 5).map((x) => ({ ...(x.key ? { key: x.key } : {}), title: x.title, assigned: x.assigned, state: x.state })),
  };
}

export async function get(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  if (!visibleTo(ctx, t)) raise(ctx, "permission.not_found", "That task is not available.");
  return { task: await withAsk(ctx, t, out(ctx, t)) };
}

/** The chat, to a reader who may open it. */
async function openChat(ctx: TasksCtx, threadId: string): Promise<ChatScope | null> {
  if (!ctx.call) return null;
  try {
    return ((await ctx.call("threads.get", { threadId })) as { thread?: ChatScope } | null)?.thread ?? {};
  } catch {
    return null; // whatever the reason, the chat is not named
  }
}
const mayOpen = async (ctx: TasksCtx, threadId: string): Promise<boolean> => (await openChat(ctx, threadId)) !== null;

/** The chat a held act was asked in, so Open leads to its card, and the project that chat belongs to, so Home shows the request on the project's goal: handed out only to someone who may open that chat. */
async function withAsk<T extends object>(ctx: TasksCtx, t: Task, shown: T): Promise<T & { askThreadId?: string; askProjectId?: string }> {
  const threadId = t.workingNotes[ASKED_IN];
  const card = await withStoppedChat(ctx, t, shown);
  const chat = threadId ? await openChat(ctx, threadId) : null;
  if (!threadId || !chat) return card;
  const askProjectId = await projectOfChat(chat, {
    // read as the reader: a goal they may not see names no project
    goal: async (goalId) => ((await ctx.call?.("goals.get", { goalId })) as { goal?: { projectId?: unknown } } | null)?.goal ?? {},
    task: async () => ({}), // which goal a task works for is asked by the server only
  }).catch(() => null);
  return { ...card, askThreadId: threadId, ...(askProjectId ? { askProjectId } : {}) };
}

/** A "stopped" card made before it noted its chat: it names the chat its task was worked in, to someone who may open that one. */
async function withStoppedChat<T extends object>(ctx: TasksCtx, t: Task, shown: T): Promise<T> {
  if (t.kind !== "unblock" || !t.parentTaskId || t.workingNotes["thread"] || !STOPPED_WORDS.test(t.summary ?? "")) return shown;
  const parent = namedTask(ctx, t.parentTaskId);
  const chat = parent ? (parent.workerThread ?? parent.threadId) : undefined;
  if (!chat || !(await mayOpen(ctx, chat))) return shown;
  return { ...shown, workingNotes: { ...(shown as { workingNotes?: Record<string, string> }).workingNotes, thread: chat } };
}
const STOPPED_WORDS = /without passing the task on|could not work on it/i;

export async function list(ctx: TasksCtx, input: In): Promise<unknown> {
  const f: ListFilter = {
    scope: input.scope,
    states: input.states,
    kinds: input.kinds,
    recordId: input.recordId,
    runId: input.runId,
    assignee: input.assignee,
    sourceId: input.sourceId,
    includeSnoozed: input.includeSnoozed,
  };
  const rows = listTasks(ctx, f);
  const p = page(rows, input.cursor, input.limit);
  const idx = openIndex(ctx.db);
  return clean({ tasks: p.rows.map((t) => outFor(ctx, t, idx)), next: p.next, total: p.total });
}

export async function needsYouList(ctx: TasksCtx, input: In): Promise<unknown> {
  // what was asked in a chat is told only to someone who may open that chat
  if (input.askedIn !== undefined && !(await mayOpen(ctx, input.askedIn))) return { items: [], total: 0 };
  const items = needsYou(ctx, input.askedIn);
  const idx = openIndex(ctx.db);
  const limit = input.limit ?? 50;
  return {
    items: await Promise.all(items.slice(0, limit).map(async (i) =>
      clean({
        task: await withAsk(ctx, i.task, outFor(ctx, i.task, idx)),
        reason: i.reason,
        handledBy: i.handledBy,
        yourTurn: i.handledBy === undefined && i.yourTurn === true ? true : undefined,
      }),
    )),
    total: items.length,
  };
}

export async function countNeedsYou(ctx: TasksCtx, _input: In): Promise<unknown> {
  // exactly the rows of the Needs you group: every task whose next move is the reader's, each once
  const n = needsYou(ctx).filter((i) => i.handledBy === undefined && i.yourTurn === true).length;
  return { count: n };
}

export async function myWorkList(ctx: TasksCtx, input: In): Promise<unknown> {
  const r = myWork(ctx, (input.section ?? "open") as Section);
  const p = page(r.tasks, input.cursor, input.limit);
  const idx = openIndex(ctx.db);
  return clean({ tasks: p.rows.map((t) => outFor(ctx, t, idx)), counts: r.counts, next: p.next, total: p.total });
}

const EDIT_FIELDS = [
  "title",
  "summary",
  "why",
  "due",
  "effort",
  "priority",
  "labels",
  "start",
  "recur",
  "fields",
  "blocks",
  "parentTaskId",
] as const;
const FIELD_WORDS: Record<string, string> = {
  title: "the title",
  summary: "the summary",
  why: "the reason",
  due: "the due date",
  effort: "the estimate",
  priority: "the priority",
  labels: "the labels",
  start: "the start date",
  recur: "the repeat",
  fields: "the fields",
  blocks: "the content",
  parentTaskId: "the parent",
};
function wordsOf(k: string, v: unknown): string {
  if (v === undefined || v === null) return "empty";
  if ((k === "due" || k === "start") && typeof v === "number") return new Date(v).toISOString().slice(0, 10);
  if (k === "blocks") return "different";
  return typeof v === "string" ? `"${v}"` : Array.isArray(v) ? (v.length ? v.join(", ") : "empty") : JSON.stringify(v);
}
/** Refuse an edit made on an old version, and say what the fields it tried to change hold now. */
function staleVersion(ctx: TasksCtx, t: Task, input: In): never {
  const rec = t as unknown as Record<string, unknown>;
  const current: Record<string, unknown> = {};
  const lines: string[] = [];
  for (const k of EDIT_FIELDS) {
    if (!(k in input) || (input as Record<string, unknown>)[k] === undefined) continue;
    current[k] = rec[k] ?? null;
    lines.push(`${FIELD_WORDS[k] ?? k} is now ${wordsOf(k, rec[k])}`);
  }
  const what = lines.length ? ` Now ${lines.join("; ")}.` : "";
  // who changed it last, so the second person's page can say who
  const by = historyOf(ctx.db, t.id).find((h) => h.type === "updated")?.by;
  raise(
    ctx,
    "validation.precondition_failed",
    `This task changed while you were editing it.${what} Your change was not saved.`,
    { reason: "stale_version", version: t.version, updatedAt: t.updatedAt, current, ...(by ? { by } : {}) },
  );
}

/** The words an agent is given to work by. */
const WORK_WORDS: ReadonlySet<string> = new Set(["title", "summary", "why", "blocks", "doneWhen"]);
/** Whose word the work of this task is, for the turns it starts (modules/engine/word.ts). A task the server makes for a goal has the goal's.
 * It fails loud: words that changed must not stay marked as the person's. */
async function saveWord(ctx: TasksCtx, t: Task, made: boolean): Promise<void> {
  if (t.source?.kind === "gate") return; // a held act is decided, not worked
  const goal = ctx.callerModule === "goals" ? t.workingNotes["goal.id"] : undefined;
  await ctx.call?.("host.hook.call.engine.set_word", { input: { id: t.id, ...(t.threadId ? { threadId: t.threadId } : {}), made, ...(goal ? { like: goal } : {}) } });
}

export async function update(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  // linking the thread someone made on opening a task is open to anyone who sees it; every other change is for someone on the task
  const onlyThread = Object.keys(input).every(
    (k) => k === "taskId" || k === "threadId" || k === "idempotencyKey" || k === "expectedVersion",
  );
  if (onlyThread ? !visibleTo(ctx, t) && !isTrustedService(whoIs(ctx)) : !mayEdit(ctx, t))
    raise(ctx, "validation.precondition_failed", "Only someone on this task can change it.", { reason: "wrong_actor" });
  guardHeldWords(ctx, t);
  if (!onlyThread && !isTrustedService(ctx.principal) && ctx.callerModule !== "gate") guardPersonOnly(ctx, t);
  if (!onlyThread) guardBudgetCard(ctx, t);
  if (!isOpen(t.state) && !onlyThread)
    raise(ctx, "validation.precondition_failed", "Reopen the task before editing it.", { reason: "closed" });
  // two people editing the same task: the second save is told it changed and what it is now, and nothing is overwritten
  if (typeof input.expectedVersion === "number" && input.expectedVersion !== t.version) staleVersion(ctx, t, input);
  const safe = await withKeysKept(ctx, input, ["title", "summary", "why", "blocks", "labels", "fields"]);
  if (safe) return update(ctx, safe);
  const remembers = promotionOf(t) !== undefined && !isTrustedService(ctx.principal);
  const locked = t.source?.kind === "gate" || t.payloadHash !== undefined || remembers;
  // what is remembered is the fact itself, so other words here would have the person say yes to something they did not read
  if (remembers && (input.summary !== undefined || input.why !== undefined))
    raise(ctx, "validation.field_locked", "This request says what would be remembered, so its words are locked.", { field: input.summary !== undefined ? "summary" : "why" });
  const changed: string[] = [];
  const set = (
    k:
      | "title"
      | "blocks"
      | "summary"
      | "why"
      | "due"
      | "effort"
      | "priority"
      | "labels"
      | "start"
      | "fields"
      | "recur"
      | "parentTaskId"
      | "workerThread",
    v: unknown,
  ): void => {
    const rec = t as unknown as Record<string, unknown>;
    if (JSON.stringify(rec[k]) === JSON.stringify(v)) return;
    if (v === undefined) delete rec[k];
    else rec[k] = v;
    changed.push(k);
  };
  if ("title" in input && input.title !== undefined) {
    const title = String(input.title).trim();
    if (!title) raise(ctx, "validation.precondition_failed", "A task needs a title.", { reason: "title_required" });
    if (locked && title !== t.title)
      raise(ctx, "validation.field_locked", "This request is the exact act that was held, so its title is locked.", {
        field: "title",
      });
    set("title", title);
  }
  if ("blocks" in input && input.blocks !== undefined) {
    if (locked && JSON.stringify(input.blocks) !== JSON.stringify(t.blocks))
      raise(
        ctx,
        "validation.field_locked",
        "This request shows the exact act that was held, so its preview is locked.",
        { field: "blocks" },
      );
    set("blocks", input.blocks as Block[]);
  }
  if ("summary" in input && input.summary !== undefined)
    set("summary", nonEmpty(input.summary) ? input.summary : undefined);
  if ("why" in input && input.why !== undefined) set("why", nonEmpty(input.why) ? input.why : undefined);
  if ("due" in input && input.due !== undefined) set("due", input.due === null ? undefined : (input.due as number));
  if ("effort" in input && input.effort !== undefined)
    set("effort", input.effort === null ? undefined : (input.effort as number));
  if ("priority" in input && input.priority !== undefined) set("priority", input.priority ?? undefined);
  if ("labels" in input && input.labels !== undefined) set("labels", [...new Set<string>(input.labels)]);
  if ("start" in input && input.start !== undefined) set("start", input.start ?? undefined);
  if ("recur" in input && input.recur !== undefined) set("recur", input.recur ?? undefined);
  if ("doneWhen" in input && input.doneWhen !== undefined) {
    // what proves the task done, "kind:name"; empty clears it. The same permission as tasks.done_when (someone who may let the task go), not the wider right to edit, and the same refusals as at creation
    if (!isTrustedService(whoIs(ctx)) && !mayLetGo(ctx, t))
      raise(ctx, "validation.precondition_failed", "Only someone on this task can say what proves it done.", {
        reason: "wrong_actor",
      });
    const text = String(input.doneWhen);
    if (text === "") {
      if (t.doneWhen !== undefined) {
        ctx.db.run("DELETE FROM tasks_proof WHERE task_id = ?", t.id);
        delete t.doneWhen;
        changed.push("doneWhen");
      }
    } else {
      const at = text.indexOf(":");
      const kind = text.slice(0, at),
        key = text.slice(at + 1);
      await checkProof(ctx, t, kind, key);
      const next = { kind: kind as DoneWhenKind, key: key.trim().toLowerCase() };
      if (JSON.stringify(t.doneWhen) !== JSON.stringify(next)) {
        t.doneWhen = next;
        changed.push("doneWhen");
      }
    }
  }
  if ("fields" in input && input.fields !== undefined) {
    const next: Record<string, unknown> = { ...t.fields };
    for (const [k, v] of Object.entries(input.fields as Record<string, unknown>)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    set("fields", next);
    // the same rule as on create, but only when this patch itself names a project: a link moved or removed since stays moved when any other field is edited. A project set to null clears the field and leaves the link as it is (take the link off with tasks.links.remove).
    const patch = input.fields as Record<string, unknown>;
    const proj = projectNamed(ctx, patch);
    if (typeof proj === "string" && proj !== "" && t.recordId !== proj) {
      t.recordId = proj;
      changed.push("recordId");
    }
  }
  if ("parentTaskId" in input && input.parentTaskId !== undefined) {
    const to: string | null = input.parentTaskId;
    if (to !== null) {
      if (to !== t.parentTaskId && !namedTask(ctx, to))
        raise(ctx, "validation.precondition_failed", "The parent task does not exist.", {
          reason: "parent_missing",
          taskId: to,
        });
      // a child moves between parents: never under itself or one of its own children
      for (
        let at: string | undefined = to, hops = 0;
        at !== undefined && hops < 100;
        at = findTask(ctx.db, at)?.parentTaskId, hops++
      ) {
        if (at === t.id)
          raise(ctx, "validation.precondition_failed", "A task cannot sit under itself.", { reason: "parent_loop" });
      }
      if (t.kind === "unblock" && to !== t.parentTaskId) checkHides(ctx, to);
    }
    set("parentTaskId", to ?? undefined);
  }
  if ("workerThread" in input && typeof input.workerThread === "string") set("workerThread", input.workerThread);
  // a task whose thread could not be made when it was created is linked to the one made later; a thread already linked is never replaced
  if ("threadId" in input && typeof input.threadId === "string" && t.threadId === undefined) {
    t.threadId = input.threadId;
    changed.push("threadId");
  }
  if (changed.length) {
    if (changed.some((k) => WORK_WORDS.has(k))) await saveWord(ctx, t, false);
    touchAndTell(ctx, ctx.db, "task.updated", t, { fields: changed }, { type: "updated", by: ctx.principal.id });
  }
  // a thread linked later gets the people and agents of the slots, as one made with the task does
  if (changed.includes("threadId")) await syncThread(ctx, t);
  return { task: out(ctx, t) };
}

/** Passing on or finishing a task that is somebody's decision: a review, an approval or a signature, or any task that is in review or waits for its approval. */
const decidesByMove = (t: Task, to: TaskState): boolean =>
  (to === "done" || to === "awaiting_approval") &&
  (!["work", "answer", "unblock"].includes(t.kind) || t.state === "in_review" || t.state === "awaiting_approval");

/** The parts of Vyre that close the card of a decision made in them, after their own check of who decided. */
const CLOSES_ITS_CARD: readonly string[] = ["access", "conflicts", "esign", "files", "memory", "vault-requests"];
/** A person, the server, a call a person said yes to, or one of those parts. Any other caller finishes a review through tasks.act. */
const mayDecideByMove = (ctx: TasksCtx): boolean =>
  ctx.principal.kind === "person" ||
  isTrustedService(ctx.principal) ||
  ctx.approvedBy !== undefined ||
  (ctx.callerModule !== undefined && CLOSES_ITS_CARD.includes(ctx.callerModule));

export async function transition(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const who = whoIs(ctx);
  // a held act is approved or sent back through tasks.act, which mints the approval token and releases or drops the hold
  if (
    t.source?.kind === "gate" &&
    !isTrustedService(who) &&
    t.state === "awaiting_approval" &&
    (input.to === "done" || input.to === "doing")
  ) {
    raise(ctx, "validation.precondition_failed", "Approve or send back a held act from the request itself.", {
      reason: "use_act",
    });
  }
  // the same for calling a held act off: the person it asks decides, not an agent. No card is made for it (tasks.move_asks), so it is refused here
  if (input.to === "canceled" && isOpen(t.state) && mayNotTakeOff(ctx, t) === "held_act")
    raise(ctx, "validation.precondition_failed", "This waits for a person to decide.", { reason: "held_act" });
  // memory saves what is approved and closes the card itself; closing only the card would remember nothing
  if (promotionOf(t) !== undefined && !isTrustedService(who) && ctx.callerModule !== "memory" && t.state === "awaiting_approval")
    raise(ctx, "validation.precondition_failed", "Allow or deny this from the request itself.", { reason: "use_act" });
  if (input.to === "doing") await mayStartWaiting(ctx, t);
  const to = input.to as TaskState;
  await checkMaker(ctx, t, to);
  // memory takes back its own request when the fact is gone, whoever took the fact away (it has checked that they may): only that, never a yes
  const takenBack = to === "canceled" && promotionOf(t) !== undefined && ctx.callerModule === "memory";
  const checked = checkMove(ctx, t, to, { note: input.note, expectedFrom: input.expectedFrom, takenBack });
  // the same for a review or an approval an agent wants to finish: tasks.act asks who it was given to (authority-whens.ts, tasks.act_decides), and this way round would ask nobody
  if (decidesByMove(t, to) && !mayDecideByMove(ctx))
    raise(ctx, "validation.precondition_failed", "Approve a review from the request itself (tasks_act, approve).", {
      reason: "use_act",
    });
  const safe = await withKeysKept(ctx, input, ["note"]);
  if (safe) return transition(ctx, safe);
  const applied = commitMove(ctx, t, to, checked);
  if (applied.took) await syncThread(ctx, t);
  return { task: out(ctx, t) };
}

export async function assign(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const slot = input.slot as Slot;
  const to: Assignee | null = input.to ? (await byId(ctx, { to: asAssignee(input.to) })).to : null;
  guardGateSlots(ctx, t);
  guardPersonOnly(ctx, t);
  mustEdit(ctx, t, "change who is on it");
  // what waits on a role or group is decided by those who have it, so only they hand it on: managing the task is not holding the role
  const held = t[slot];
  const decides = isRequest(t.kind) || (slot !== "assigned" && slot === actionableSlot(t.state));
  if (decides && (held?.kind === "role" || held?.kind === "group") && !isTrustedService(ctx.principal) && !seated(ctx, t, held, whoOn(ctx, t, "act")))
    raise(ctx, "validation.precondition_failed", "Only someone who has that role or group can hand this on.", { reason: "wrong_actor" });
  guardBudgetCard(ctx, t);
  // who a request was given to says whose it is to decide (authority-whens.ts, tasks.act_decides): an agent that could change it could give itself somebody's question or review and settle it. Handing it over (tasks.delegate) asks whoever it waits for.
  if (t.kind !== "work" && slot === "assigned" && ctx.principal.kind !== "person" && !isTrustedService(ctx.principal))
    raise(ctx, "validation.precondition_failed", "Only a person changes who a request was given to. Hand it over instead (tasks_delegate).", {
      reason: "agent_cannot_reassign",
    });
  if (!isOpen(t.state))
    raise(ctx, "validation.precondition_failed", "Reopen the task before changing who is on it.", { reason: "closed" });
  if (to === null && slot === "assigned")
    raise(ctx, "validation.precondition_failed", "A task always has someone it is assigned to.", {
      reason: "assigned_required",
    });
  if (
    to === null &&
    ((slot === "reviewer" && t.state === "in_review") || (slot === "approver" && t.state === "awaiting_approval"))
  ) {
    raise(
      ctx,
      "validation.precondition_failed",
      "The task is waiting on that person. Hand it to someone else instead.",
      { reason: "slot_in_use" },
    );
  }
  const next = { assigned: t.assigned, reviewer: t.reviewer, approver: t.approver, [slot]: to ?? undefined } as {
    assigned: Assignee;
    reviewer?: Assignee | undefined;
    approver?: Assignee | undefined;
  };
  const policy = readPolicy(ctx.db);
  checkSlots(ctx, t.kind, next, policy);
  if (!policy.allowSelfReview) keepsPerson(ctx, t, slot, to);
  await checkOutside(ctx, [to ?? undefined]);
  const from = t[slot] ?? null;
  if (sameAssignee(from ?? undefined, to ?? undefined)) return { task: out(ctx, t) };
  await refuseHandover(ctx, t, to);
  await namesFor(ctx, t, to);
  if (to === null) delete (t as unknown as Record<string, unknown>)[slot];
  else t[slot] = to;
  // a request put away by one person shows again to whoever it goes to
  if (slot === "assigned" || slot === actionableSlot(t.state)) {
    delete t.snoozedUntil;
    t.workingNotes = withoutAway(t.workingNotes);
  }
  if (slot === "assigned") {
    stampStarter(ctx, t);
    delete t.takenBy;
    delete t.takenAt;
    const r = await responsibleFor(ctx, t.assigned);
    if (r !== undefined) t.responsible = r;
    else delete t.responsible;
  }
  touchAndTell(
    ctx,
    ctx.db,
    "task.assigned",
    t,
    { slot, to, from, title: t.title, by: ctx.principal.id },
    { type: "assigned", by: ctx.principal.id },
  );
  await syncThread(ctx, t);
  // the one it was taken from leaves its thread, so they stop hearing a task that is no longer theirs
  await unseat(ctx, t, from);
  return { task: out(ctx, t) };
}

export async function snooze(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  if (!isOpen(t.state))
    raise(ctx, "validation.precondition_failed", "Only an open task can be snoozed.", { reason: "task_closed" });
  if (!actionableByMe(ctx, t) && !isTrustedService(ctx.principal))
    raise(ctx, "validation.precondition_failed", "Only the person this task is waiting on can snooze it.", {
      reason: "wrong_actor",
    });
  const aside = input.aside === true;
  const onWord = aside && (await toldToSetAside(ctx, t));
  if (aside && !onWord && ownCard(ctx, t)) raise(ctx, "validation.precondition_failed", NOT_TOLD, { reason: "wrong_actor" });
  if (!onWord) guardHeldWords(ctx, t);
  guardLimitAway(ctx, t);
  if (!onWord) guardOwnAway(ctx, t);
  if (!aside && input.until === undefined) raise(ctx, "validation.bad_input", "Say until when, or set it aside.", { reason: "no_time" });
  // setting an ask aside, and bringing one back, is the person's own (an agent only passes their words on, told-aside.ts): an agent that wants it back says so in chat, where the person decides
  // the date itself means set aside, however it arrives
  if (!onWord && (aside || isSetAside(input.until) || isSetAside(t.snoozedUntil)) && ctx.principal.kind !== "person")
    raise(ctx, "validation.precondition_failed", "Only a person sets an ask aside or brings it back.", { reason: "wrong_actor" });
  // setting aside is for the whole request and its held action, so a shared one is not set aside; Later (putAway below) hides it for the one who pressed
  const slot = actionableSlot(t.state);
  const waitsOn = slot ? t[slot] : undefined;
  if ((aside || isSetAside(input.until)) && (waitsOn?.kind === "role" || waitsOn?.kind === "group"))
    raise(ctx, "validation.precondition_failed", "Several people can answer this, so one of them cannot set it aside for all.", { reason: "shared_ask" });
  const until: number | null = aside ? SET_ASIDE : (input.until ?? null);
  if (until !== null && until <= ctx.now())
    raise(ctx, "validation.precondition_failed", "Pick a time in the future.", { reason: "past_time" });
  if (!putAway(ctx, t, until)) return { task: out(ctx, t) }; // the same request again: its history tells of it already
  const block = t.workingNotes["chat.block"];
  const told = aside ? { until, aside, ...(block ? { blockId: block } : {}) } : { until };
  touchAndTell(ctx, ctx.db, "task.snoozed", t, told, { type: "snoozed", by: ctx.principal.id });
  return { task: out(ctx, t) };
}

/** Who put a shared request away is written by Later alone. */
function guardAwayNote(ctx: TasksCtx, key: string): void {
  if (key.startsWith(AWAY)) raise(ctx, "validation.field_locked", "Only Later writes that.", { field: key });
}

/** Puts a task away until then, or brings it back. False when it was so already. A person does that to a shared task for themselves only. */
export function putAway(ctx: TasksCtx, t: Task, until: number | null): boolean {
  guardProgramAway(ctx, t, until);
  const slot = actionableSlot(t.state);
  if (ctx.principal.kind === "person" && slot && isShared(t[slot])) {
    const person = ctx.actingFor ?? ctx.principal.id;
    if ((awayUntil(t, person) ?? null) === until) return false;
    const notes = { ...t.workingNotes };
    if (until === null) {
      delete notes[awayKey(person)];
      delete t.snoozedUntil;
    } else notes[awayKey(person)] = String(until);
    t.workingNotes = notes;
    return true;
  }
  if ((t.snoozedUntil ?? null) === until) return false;
  if (until === null) delete t.snoozedUntil;
  else t.snoozedUntil = until;
  return true;
}

const PROGRAM_AWAY = 7 * 86_400_000;

/**
 * A tool that runs as its person (an outside AI app, a terminal sign-in) puts a question off for a week at most, and never pushes one already put off further: else it could hide the question
 * from the person for good. Their own press in Vyre has no limit.
 */
function guardProgramAway(ctx: TasksCtx, t: Task, until: number | null): void {
  if (until === null || ctx.principal.kind !== "person" || isPersonPress(ctx)) return;
  if (t.kind === "work" && t.state !== "in_review" && t.state !== "awaiting_approval") return;
  const now = ctx.now();
  const person = ctx.actingFor ?? ctx.principal.id;
  const already = Math.max(t.snoozedUntil ?? 0, awayUntil(t, person) ?? 0);
  if (until > now + PROGRAM_AWAY || (already > now && until > already))
    raise(ctx, "validation.precondition_failed", "A connected tool can put this off for a week at most, once. To wait longer, do it in Vyre.", { reason: "program_away" });
}

/** An agent does not put away what waits for a person: it would look as if the person had. */
function guardOwnAway(ctx: TasksCtx, t: Task): void {
  if (ctx.principal.kind !== "agent" || (t.kind === "work" && t.state !== "in_review" && t.state !== "awaiting_approval")) return;
  const slot = actionableSlot(t.state);
  const holder = slot ? t[slot] : undefined;
  if (holder && !(holder.kind === "agent" && holder.id === ctx.principal.id))
    raise(ctx, "validation.precondition_failed", "Only a person puts away what waits for them.", { reason: "wrong_actor" });
}

export async function take(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const me = ctx.principal.id;
  if (!isOpen(t.state))
    raise(ctx, "validation.precondition_failed", "A finished task cannot be taken.", { reason: "closed" });
  if (t.assigned.kind !== "group" && t.assigned.kind !== "role")
    raise(ctx, "validation.precondition_failed", "Only a task given to a group or a role is taken.", {
      reason: "not_shared",
    });
  // a request is taken to be answered, and an agent can not answer one that is not its own: taken by an agent it would only be gone from everybody's list
  if (ctx.principal.kind === "agent" && (t.kind !== "work" || t.state === "in_review" || t.state === "awaiting_approval"))
    raise(ctx, "validation.precondition_failed", "Only a person takes a request that waits for a group or a role.", {
      reason: "person_takes",
    });
  if (!seated(ctx, t, t.assigned, whoOn(ctx, t, "act")))
    raise(ctx, "validation.precondition_failed", "Only someone in that group or role can take it.", { reason: "wrong_actor" });
  if (t.takenBy === me) return { task: out(ctx, t) };
  if (t.takenBy !== undefined && !(ctx.principal.kind === "person" && takerOf(t) === undefined && actionableByMe(ctx, t)))
    raise(ctx, "validation.precondition_failed", `Taken by ${t.takenBy}.`, { reason: "taken", takenBy: t.takenBy });
  t.takenBy = me;
  t.takenAt = ctx.now();
  touchAndTell(ctx, ctx.db, "task.taken", t, { by: me }, { type: "taken", by: me });
  // whoever took it is in its thread from now on
  await syncThread(ctx, t);
  return { task: out(ctx, t) };
}

export async function release(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const me = ctx.principal.id;
  if (t.takenBy === undefined)
    raise(ctx, "validation.precondition_failed", "Nobody has taken this task.", { reason: "not_taken" });
  const freed = ctx.principal.kind === "person" && takerOf(t) === undefined && actionableByMe(ctx, t);
  if (!freed && t.takenBy !== me && t.takenBy !== ctx.actingFor && !isTrustedService(ctx.principal))
    raise(ctx, "validation.precondition_failed", `Only ${t.takenBy} can give it back.`, { reason: "wrong_actor" });
  const by = t.takenBy;
  delete t.takenBy;
  delete t.takenAt;
  touchAndTell(ctx, ctx.db, "task.released", t, { by }, { type: "released", by: me });
  return { task: out(ctx, t) };
}

const CANCELERS: readonly Actor[] = ["assigned", "reviewer", "approver", "creator", "responsible"];
export const mayLetGo = (ctx: TasksCtx, t: Task): boolean =>
  mayAct(ctx, t, { action: "cancel", to: "canceled", actors: CANCELERS, noteRequired: false }, whoOn(ctx, t, "act"));

/** Why this caller may not take the task off the list it is on, or null. The server and the part of Vyre that made the card may; a person by standing on it; an agent only what waits for it or what it made. */
function mayNotTakeOff(ctx: TasksCtx, t: Task): "held_act" | "wrong_actor" | null {
  if (isTrustedService(ctx.principal) || clearsItsCard(ctx)) return null;
  // the engine takes its own question away in the name of whoever changed the limit, who need not be the one that was asked
  if (isLimitCard(t) && ctx.callerModule === "engine" && ctx.forwarded !== true) return null;
  if (isLimitCard(t) && !isEngine(ctx) && !isOwnPress(ctx)) return "held_act";
  if (keptFrom(ctx, t)) return t.source?.kind === "gate" ? "held_act" : "wrong_actor";
  return mayLetGo(ctx, t) ? null : "wrong_actor";
}
/** Does this task wait for somebody else, so that an agent (or an automation) may not take it off their list? */
export const keptFrom = (ctx: TasksCtx, t: Task): boolean => mayBeKeptFrom(ctx) && waitsForAnother(t, ctx.principal);
const mayBeKeptFrom = (ctx: TasksCtx): boolean => ctx.principal.kind !== "person" && !isTrustedService(ctx.principal) && !clearsItsCard(ctx);
/** Only a person puts a request that waits for somebody else behind another task (lib/whose-list.ts). The Gate says the same before it asks anybody (host/src/daemon/hide-refusal.ts). */
function checkHides(ctx: TasksCtx, above: string | undefined): void {
  const t = above === undefined ? null : findTask(ctx.db, above);
  if (t && mayBeKeptFrom(ctx) && hiddenBehind(t, ctx.principal)) raise(ctx, "validation.precondition_failed", NOT_BEHIND, { reason: "wrong_actor" });
}

/** Withdraw the open requests of a stopped chat or run, or one request or task, with a note. */
export async function withdraw(ctx: TasksCtx, input: In): Promise<unknown> {
  const hasSource = input.sourceKind !== undefined && input.sourceId !== undefined;
  if (input.taskId === undefined && !hasSource)
    raise(ctx, "validation.bad_input", "Say which request to withdraw: a task, or a source kind and id.", {
      errors: ["/taskId: required unless sourceKind and sourceId are given"],
    });
  const note = String(input.note ?? "").trim();
  if (!note) raise(ctx, "validation.precondition_failed", "Add a note that says why.", { reason: "note_required" });
  const rows =
    input.taskId !== undefined
      ? allTasks(ctx.db, "c.id = ?", input.taskId)
      : allTasks(ctx.db, "m.source_kind = ? AND m.source_id = ?", input.sourceKind, input.sourceId);
  // the note is kept only for someone who may take at least one of these off
  const theirs = rows.some(
    (t) =>
      isOpen(t.state) &&
      (isRequest(t.kind) || input.taskId !== undefined) &&
      mayNotTakeOff(ctx, t) === null &&
      (input.taskId === undefined || !hasSource || (t.source?.kind === input.sourceKind && t.source?.id === input.sourceId)),
  );
  if (theirs) {
    const safe = await withKeysKept(ctx, input, ["note"]);
    if (safe) return withdraw(ctx, safe);
  }
  let n = 0;
  for (const t of rows) {
    if (!isOpen(t.state)) continue;
    // a source that stopped takes its requests with it; plain work is let go one task at a time, by someone on it
    if (!isRequest(t.kind) && input.taskId === undefined) continue;
    const reason = mayNotTakeOff(ctx, t);
    if (reason !== null) {
      if (input.taskId === undefined) continue;
      raise(ctx, "validation.precondition_failed", reason === "held_act" ? "This waits for a person to decide." : "Only someone on this task can let it go.", { reason });
    }
    if (
      input.taskId !== undefined &&
      hasSource &&
      (t.source?.kind !== input.sourceKind || t.source?.id !== input.sourceId)
    )
      continue;
    t.state = "canceled";
    t.workingNotes = { ...t.workingNotes, withdrawn: note };
    delete t.snoozedUntil;
    touchAndTell(
      ctx,
      ctx.db,
      "task.withdrawn",
      t,
      { note, sourceKind: t.source?.kind, sourceId: t.source?.id },
      { type: "withdrawn", by: ctx.principal.id, note },
    );
    n += 1;
  }
  return { withdrawn: n };
}

/** A task in no project that is for its own people, and so is every task above it. */
function forItsOwnPeople(ctx: TasksCtx, t: Task): boolean {
  const seen = new Set<string>();
  for (let x: Task | null = t; x && !seen.has(x.id); x = x.parentTaskId ? getTask(ctx, x.parentTaskId) : null) {
    seen.add(x.id);
    if (x.recordId || x.fields?.["project"] || x.source?.kind === "chat" || x.source?.kind === "run") return false;
    if ([x.assigned, x.reviewer, x.approver].some((s) => s?.kind === "agent")) return false;
  }
  return true;
}

export async function followersAdd(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const f = String(input.follower ?? "").trim();
  if (!f) raise(ctx, "validation.bad_input", "Say who follows.", { errors: ["/follower: required"] });
  // following yourself needs only to see the task; adding someone else is for someone on it
  const self = f === ctx.principal.id || f === ctx.actingFor;
  if (self ? !visibleTo(ctx, t) && !isTrustedService(whoIs(ctx)) : !mayEdit(ctx, t))
    raise(ctx, "validation.precondition_failed", "Only someone on this task can add a follower.", {
      reason: "wrong_actor",
    });
  // following opens nothing: a request for a yes stays with the people it is about, so a follower it is closed to would only be told of something they can not read
  if (!self && asksYes(t) && ctx.mayAll?.([f], { perm: null, level: "view" }, { type: "task", id: t.id }) === false)
    raise(ctx, "validation.precondition_failed", "They can not open this request. Hand it to them instead, then they can read it and decide.", {
      reason: "not_open_to_them",
    });
  if (!t.followers.includes(f)) {
    if (f.startsWith("usr_")) await refuseHandover(ctx, t, { kind: "person", id: f });
    // only a task in no project that is for its own people: elsewhere following somebody the task is closed to stays as it was
    const own = forItsOwnPeople(ctx, t);
    if (own && !self && f.startsWith("usr_") && ctx.mayAll?.([f], { perm: null, level: "view" }, { type: "task", id: t.id }) === false)
      raise(ctx, "validation.precondition_failed", "They can not open this task, so following it would show them nothing. Put them on the task instead.", {
        reason: "not_open_to_them",
      });
    t.followers = [...t.followers, f];
    touchAndTell(ctx, ctx.db, "task.follower_added", t, { follower: f }, { type: "follower_added", by: ctx.principal.id });
  }
  return { task: out(ctx, t) };
}
export async function followersRemove(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const f = String(input.follower ?? "");
  if (f !== ctx.principal.id && f !== ctx.actingFor) mustEdit(ctx, t, "remove a follower");
  if (t.followers.includes(f)) {
    t.followers = t.followers.filter((x) => x !== f);
    touchAndTell(
      ctx,
      ctx.db,
      "task.follower_removed",
      t,
      { follower: f },
      { type: "follower_removed", by: ctx.principal.id },
    );
  }
  return { task: out(ctx, t) };
}

/** Reserved working-note keys. A Gate hold writes its decision id and payload hash once; they land in columns, never in the notes, and are never edited. */
/** The Gate, or the server: a call made by a gate capability (callerCap is set by the pipeline) or by a service the host itself runs (HOST_OWN_SERVICES, an allow-list). */
export const mayMakeGateTask = (ctx: TasksCtx): boolean =>
  isHostOwnService(ctx.principal) || (typeof ctx.callerCap === "string" && ctx.callerCap.startsWith("gate."));

/** The goal.* working notes (which goal a task belongs to, and that it is a budget card) are the goals module's: written by it (the pipeline sets callerCap, a caller cannot) or by the server, never by a person or an agent. */
export const mayWriteGoalNote = (ctx: TasksCtx): boolean => isTrustedService(ctx.principal) || (ctx.callerCap?.startsWith("goals.") ?? false);
export const RESERVED_NOTES = { decision_id: "decisionId", payload_hash: "payloadHash" } as const;

/** The note on an answered question that says who answered, as {kind, id}. */
export const ANSWERED_BY = "answered_by";
/** What a question was answered with is written by answering it (tasks.act), never as a note: a note would put words in the mouth of the person who was asked. */
const holdsTheAnswer = (kind: TaskKind, key: string): boolean =>
  (kind === "answer" || kind === "unblock") && (key === "answer" || key === "outputs" || key === ANSWERED_BY);
/** The questions a task put to people (NOTE.asked in baton.ts): asking writes the list (tasks.ask), so no other task can be passed off as an answered question. */
const ASKED_NOTE = "asked";
const ASKED_LOCKED = "A question gets on this list by asking it.";
const ANSWER_LOCKED = "Only the person who was asked gives the answer, by answering the question.";

/** The working note that names the person an agent's turns on a task act for (the engine's task baton reads it). */
export const BATON_OWNER = "baton.owner";
/** The notes a Run's step writes on a task it makes (automation.id, automation.trigger): set at create by a service, never after. */
export const AUTOMATION_NOTES = "automation.";
/** The person an agent was acting for when it made the task (set by tasks.create from the session only). */
export const BATON_ACTING_FOR = "baton.acting_for";
/** The server's line on a task that waits for a person's yes (the engine's task baton writes it). */
export const BATON_WAITING = "baton.waiting";
const isPersonId = (v: unknown): v is string => typeof v === "string" && v.startsWith("usr_");

/** Who a reminder rings: only the person who asks for it, at a time that is still ahead. Refused otherwise, so nobody is told it is set when it is not. */
function remindedPerson(ctx: TasksCtx, assigned: Assignee, due: unknown): string {
  const asking = ctx.principal.kind === "agent" ? ctx.actingFor : ctx.principal.id;
  if (assigned.kind !== "person" || assigned.id !== asking || !isPersonId(asking))
    raise(ctx, "validation.precondition_failed", "A reminder is only for the person who asks for it. Make an ordinary task for anybody else.", { reason: "remind_self_only" });
  if (typeof due !== "number" || due <= ctx.now())
    raise(ctx, "validation.precondition_failed", "No reminder is set: give a time that is still ahead.", { reason: "remind_time_passed" });
  return asking;
}

/** Who may write baton.owner: the server, or a person naming themselves. An agent, an Automation's service or a form never names a person, so nobody's authority is taken without their act. */
export function mayNameBatonOwner(ctx: TasksCtx, value: string): boolean {
  if (isTrustedService(ctx.principal)) return true;
  return ctx.principal.kind === "person" && ctx.actingFor === undefined && value === ctx.principal.id;
}

/**
 * A work task an agent holds that no person asked for (a service made it: an Automation's step, a form, a timer) waits, and the person who starts it, or hands it to an agent, by their own press
 * becomes the one the agent acts for (owner ruling 2 Nov, lead 12 Nov). Nothing changes for a task a person made or already named.
 */
export function stampStarter(ctx: TasksCtx, t: Task): void {
  if (t.kind !== "work" || t.assigned.kind !== "agent") return;
  if (isPersonId(t.createdBy) || isPersonId(t.workingNotes[BATON_OWNER])) return;
  if (!isOwnPress(ctx as { principal: { kind: string; id: string }; origin?: string; actingFor?: string })) return;
  const notes: Record<string, string> = { ...t.workingNotes, [BATON_OWNER]: ctx.principal.id };
  delete notes[BATON_WAITING]; // the line that said it waits for a person
  t.workingNotes = notes;
}

/** A person who starts a waiting task becomes whom the agent acts for: they must be able to give that agent work (Can use), as for assigning it to them (review 12 Nov, 5). */
export async function mayStartWaiting(ctx: TasksCtx, t: Task): Promise<void> {
  if (t.workingNotes[BATON_WAITING] === undefined || t.assigned.kind !== "agent") return;
  await checkOutside(ctx, [t.assigned]);
}

/** The mark of a question only one person can answer (their paid key, their own sign-in, their goal's budget). Set when the task is made, never removed. */
export const PERSON_ONLY = "person.only";

/** Such a question is not moved to anybody, by anybody: a yes counts for what the person it was asked of pays or signs in to. */
export function guardPersonOnly(ctx: TasksCtx, t: Task): void {
  if (t.workingNotes[PERSON_ONLY] !== undefined || t.workingNotes["gate.person_only"] === "1")
    raise(ctx, "validation.precondition_failed", "This is asked of one person. It cannot be passed to anyone else.", {
      reason: "person_only",
    });
}

/** Such a question ends by that person's own press: nobody else, and no agent in their name, answers it, cancels it, puts it away or deletes it. */
export function guardOwnAnswer(ctx: TasksCtx, t: Task): void {
  if (t.workingNotes[PERSON_ONLY] === undefined || isTrustedService(whoIs(ctx))) return;
  const own = ctx.principal.kind === "person" && (ctx.actingFor === undefined || ctx.actingFor === ctx.principal.id);
  if (!own || t.assigned.kind !== "person" || ctx.principal.id !== t.assigned.id)
    raise(ctx, "validation.precondition_failed", "Only the person this was asked of can answer it.", {
      reason: "person_only",
    });
}

/**
 * Who may change who decides a Gate hold. A person-only hold (a session using someone's GitHub) is never handed on by anyone but the server; any other hold is not handed on by an agent, for the
 * person it acts for or otherwise. The marker is a note only the server writes.
 */
export function guardGateSlots(ctx: TasksCtx, t: Task): void {
  guardPromotion(ctx, t);
  if (t.source?.kind !== "gate" || isTrustedService(ctx.principal)) return;
  if (t.workingNotes["gate.person_only"] === "1")
    raise(
      ctx,
      "validation.precondition_failed",
      "This is decided by the person it was asked of. It is not handed to anyone else.",
      { reason: "person_only" },
    );
  if (ctx.principal.kind === "agent")
    raise(ctx, "validation.precondition_failed", "An agent cannot hand on an approval that was asked of a person.", {
      reason: "agent_cannot_reassign",
    });
  // the Gate follows a move only by who may decide (modules/gate syncApprover): anybody else would leave the card with one person and the held act with another, and nobody could answer
  const manages = ctx.authorize?.({ perm: null, level: "manage" }, { type: "task", id: t.id }).effect === "allow";
  if (isOpen(t.state) && !manages && !actionableByMe(ctx, t))
    raise(ctx, "validation.precondition_failed", "Only the person this waits on can hand it on.", { reason: "wrong_actor" });
}

/** The note on the question about a used-up limit (engine/handlers/spend-card.ts). The engine makes that question in the name of whoever wrote, so it is known by its module, never by who calls. */
export const LIMIT_NOTE = "engine.limit";
const isLimitCard = (t: Task): boolean => t.workingNotes[LIMIT_NOTE] !== undefined;
const isEngine = (ctx: TasksCtx): boolean => isHostOwnService(ctx.principal) || ctx.callerModule === "engine";
function guardLimitNote(ctx: TasksCtx, key: string): void {
  if (key === LIMIT_NOTE && !isEngine(ctx)) raise(ctx, "validation.field_locked", "That note belongs to the engine.", { field: key });
}

/**
 * The question about a used-up limit spends money, so only a person answers it, by pressing it. An agent is refused at once and nobody is asked for a yes: that yes would close the question and raise nothing,
 * because the engine raises only for a person's own press. Once it is answered it stays so: its buttons do nothing any more.
 */
export function guardLimitPress(ctx: TasksCtx, t: Task): void {
  if (!isLimitCard(t) || isTrustedService(ctx.principal)) return;
  if (!isOwnPress(ctx) || ctx.approvedBy !== undefined) refuseLimitPress(ctx);
  if (!isOpen(t.state)) raise(ctx, "validation.precondition_failed", "This question is over. Change the limit itself instead.", { reason: "closed" });
}
/** Only a person takes it off their own list for a while or for good: deleted, put away or put off. */
export function guardLimitAway(ctx: TasksCtx, t: Task): void {
  if (isLimitCard(t) && !isTrustedService(ctx.principal) && (!isOwnPress(ctx) || ctx.approvedBy !== undefined)) refuseLimitPress(ctx);
}
function refuseLimitPress(ctx: TasksCtx): never {
  raise(ctx, "validation.precondition_failed", "Only a person can answer this, by pressing it in Needs you.", { reason: "limit_card" });
}
/** Before anybody is asked for a yes about answering a task (impl.ts askChecks): a yes never answers this question, whoever asks. */
export function askableTask(ctx: TasksCtx, input: { taskId?: unknown }): void {
  const t = findTask(ctx.db, String(input.taskId));
  if (t && visibleTo(ctx, t) && isLimitCard(t)) refuseLimitPress(ctx);
}

/**
 * A goal's budget card asks its owner for money. Only the server words it and says who gets it: rewritten by somebody else it would show the owner agreeing to something they never read, and in other hands
 * its Done raises nothing.
 */
export function guardBudgetCard(ctx: TasksCtx, t: Task): void {
  if (isLimitCard(t) && !isEngine(ctx))
    raise(ctx, "validation.precondition_failed", "This asks about a used-up limit, so it stays as it is. Change the limit itself instead.", { reason: "limit_card" });
  if (t.workingNotes["goal.raise_to"] === undefined || isTrustedService(ctx.principal)) return;
  raise(ctx, "validation.precondition_failed", "This asks the goal's owner about its budget, so it stays as it is. Change the budget on the goal's page instead.", {
    reason: "budget_card",
  });
}

/**
 * What a person reads before they answer a held act stays as it was while it waits. Only a person changes it, by hand; an agent, an app or another module's call for one does not, or it could explain its own
 * request to them as something harmless. The Gate (its own marks) and the host's services still write. A call a person released runs from gate.release as the one who asked, so it is not the Gate's.
 */
export function guardHeldWords(ctx: TasksCtx, t: Task): void {
  if ((t.source?.kind !== "gate" && t.payloadHash === undefined) || !isOpen(t.state)) return;
  if (isHostOwnService(ctx.principal)) return;
  if (ctx.callerModule === "gate" && ctx.callerCap !== "gate.release") return;
  if (isOwnPress(ctx) && ctx.approvedBy === undefined) return;
  raise(ctx, "validation.field_locked", QUESTION_WAITS, {
    reason: "waits_for_answer",
  });
}

/**
 * A working note is read by the agents on the task as instructions (the brief, the plan), so who may write or delete one is who may change the task: someone on it, its creator or manager, or the server.
 * Seeing a task is not enough: another member, or a guest of something else, could otherwise plant instructions for someone else's agent.
 */
function mustMayNote(ctx: TasksCtx, t: Task): void {
  if (t.source?.kind === "gate" && mayMakeGateTask(ctx)) return;
  if (!mayEdit(ctx, t))
    raise(ctx, "validation.precondition_failed", "Only someone on this task can change its notes.", { reason: "wrong_actor" });
}

export async function notesSet(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const key = String(input.key ?? "");
  // the Gate marks its own held acts (it runs as the asker, so this is not a check on who): only a held act takes the mark, only as "1", and it can never be changed or removed, so nobody can clear it
  // one more: when queued mail leaves, a time only the Gate writes, once, while it sends what a person said yes to
  const leaves = key === "gate.leaves_at" && ctx.callerCap === "gate.release" && /^\d{1,16}$/.test(String(input.value ?? "")) && !t.workingNotes[key];
  // and the chat the act was asked in, once, by the Gate alone
  const askedIn = key === ASKED_IN && ctx.callerCap?.startsWith("gate.") === true && !t.workingNotes[key];
  if (key.startsWith("gate.") && (t.source?.kind !== "gate" || (String(input.value ?? "") !== "1" && !leaves && !askedIn)))
    raise(ctx, "validation.field_locked", "Only a held act carries that.", { field: key });
  if (!key.trim()) raise(ctx, "validation.bad_input", "A note needs a key.", { errors: ["/key: required"] });
  guardAwayNote(ctx, key);
  if (key.startsWith("goal.") && !mayWriteGoalNote(ctx)) raise(ctx, "validation.field_locked", "That note belongs to the goals module.", { field: key });
  guardLimitNote(ctx, key);
  if (key === PERSON_ONLY || key === "agents.turn_on") raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  if (isFailureNote(key)) raise(ctx, "validation.field_locked", "Only the run engine marks that.", { field: key });
  if (holdsTheAnswer(t.kind, key)) raise(ctx, "validation.field_locked", ANSWER_LOCKED, { field: key });
  if (key === ASKED_NOTE) raise(ctx, "validation.field_locked", ASKED_LOCKED, { field: key });
  if (key === REQUEST_NOTE || key === THREAD_ORIGIN || key.startsWith("job.")) raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  const value = String(input.value ?? "");
  // the person an agent's turns on this task act for: only that person names themselves (or the server does); an agent or an Automation never names anyone (lead 12 Nov)
  if (key === BATON_OWNER && !mayNameBatonOwner(ctx, value))
    raise(ctx, "validation.field_locked", "Only a person can start this work as themselves.", { field: key });
  if (key === BATON_WAITING && !isTrustedService(ctx.principal))
    raise(ctx, "validation.field_locked", "Only the server says that.", { field: key });
  if (key === BATON_ACTING_FOR)
    raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  // which Automation and trigger made the task: written by the Run's step when it makes the task, never changed after (an agent that rewrote the trigger would leave the outside-content rules)
  if (key.startsWith(AUTOMATION_NOTES) && !isTrustedService(ctx.principal))
    raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  // the keys above are never anyone's to write; any other note is the task's own people's
  mustMayNote(ctx, t);
  if (!leaves) guardHeldWords(ctx, t);
  const safe = await withKeysKept(ctx, input, ["value", "expectedFrom"]);
  if (safe) return notesSet(ctx, safe);
  // a writer that names the value it started from is refused when someone changed the note meanwhile: nothing is overwritten, and the refusal says what the note holds now and who changed it.
  // An agent that names none may only append (the note was empty, or its new value starts with what it holds): anything else could erase what a person saved after the agent read it. A list note
  // (Done means, the ticks) an agent changed from a stale read is merged, as the page does for people: both changes stay.
  const held = t.workingNotes[key] ?? "";
  const named = typeof input.expectedFrom === "string";
  const agent = ctx.principal.kind === "agent";
  let writing = value;
  if (named ? held !== input.expectedFrom : agent && !(held === "" || value.startsWith(held))) {
    if (agent && named && LIST_NOTES.has(key)) writing = mergeList(input.expectedFrom, value, held);
    else {
      const by = historyOf(ctx.db, t.id).find((h) => h.type === "note_set" || h.type === "updated")?.by;
      const redo = agent
        ? ` It now says: ${held === "" ? "(empty)" : held}. Make your change again on top of that, and send expectedFrom with that text.`
        : "";
      raise(
        ctx,
        "validation.precondition_failed",
        `This task changed while you were editing it. The note ${key} is now different.${redo} Your change was not saved.`,
        {
          reason: "stale_version",
          version: t.version,
          updatedAt: t.updatedAt,
          current: { [key]: held },
          ...(by ? { by } : {}),
        },
      );
    }
  }
  // the tie between a task and the question or plan it stands for is written by the chat alone: an answer from outside that chat rests on it
  if (key.startsWith("chat.") && ctx.callerModule !== "chat")
    raise(ctx, "validation.field_locked", "That note belongs to the chat the question was asked in.", { field: key });
  const reserved = (RESERVED_NOTES as Record<string, "decisionId" | "payloadHash">)[key];
  if (reserved) {
    if (t.source?.kind !== "gate" || !mayMakeGateTask(ctx))
      raise(ctx, "validation.field_locked", "Only a held act carries that.", { field: key });
    if (t[reserved] !== undefined && t[reserved] !== value)
      raise(ctx, "validation.field_locked", "That value is set once.", { field: key });
    t[reserved] = value;
  } else {
    t.workingNotes = { ...t.workingNotes, [key]: writing };
  }
  touchAndTell(ctx, ctx.db, "task.note_set", t, { key, by: ctx.principal.id }, { type: "note_set", by: ctx.principal.id });
  return { task: out(ctx, t) };
}
/** The Gate's edit of a held message: the card and the hash the approval is bound to change together. A nested call from the Gate only, on a task that is the held act, while it is still open. */
export async function heldRevise(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  if (!isSystemCall(ctx))
    raise(ctx, "validation.field_locked", "Only the Gate changes a held act.", { field: "blocks" });
  if (t.source?.kind !== "gate" || t.payloadHash === undefined)
    raise(ctx, "validation.precondition_failed", "That task is not a held act.", { reason: "not_held" });
  if (!isOpen(t.state))
    raise(ctx, "validation.precondition_failed", "That act is decided already.", { reason: "closed" });
  t.blocks = input.blocks as Block[];
  // the line the card is titled with names who it goes to, so it changes with them
  if (typeof input.title === "string") {
    t.title = input.title;
    t.summary = input.title;
  }
  t.payloadHash = String(input.payloadHash);
  t.workingNotes = { ...t.workingNotes, [REDRAWN]: String(Number(t.workingNotes[REDRAWN] ?? 0) + 1) };
  touchAndTell(ctx, ctx.db, "task.updated", t, { fields: ["blocks"] }, { type: "updated", by: ctx.principal.id });
  return { ok: true };
}
export async function notesDelete(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  const key = String(input.key ?? "");
  if (key in RESERVED_NOTES || key.startsWith("gate.") || key === REQUEST_NOTE || key.startsWith("job."))
    raise(ctx, "validation.field_locked", "That value is never removed.", { field: key });
  if (key.startsWith("chat."))
    raise(ctx, "validation.field_locked", "That note belongs to the chat the question was asked in.", { field: key });
  if (key.startsWith("goal.") && !mayWriteGoalNote(ctx)) raise(ctx, "validation.field_locked", "That note belongs to the goals module.", { field: key });
  guardLimitNote(ctx, key);
  if (holdsTheAnswer(t.kind, key)) raise(ctx, "validation.field_locked", ANSWER_LOCKED, { field: key });
  if (key === ASKED_NOTE) raise(ctx, "validation.field_locked", ASKED_LOCKED, { field: key });
  // whom an agent's turns act for, and the line that says nobody yet, are guarded as their writes are: an agent cannot drop its starter to fall back to someone else (review 12 Nov, 6)
  if (isFailureNote(key)) raise(ctx, "validation.field_locked", "Only the run engine marks that.", { field: key });
  if (key === BATON_ACTING_FOR)
    raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  // which Automation and trigger made the task: written by the Run's step when it makes the task, never changed after (an agent that rewrote the trigger would leave the outside-content rules)
  if (key.startsWith(AUTOMATION_NOTES) && !isTrustedService(ctx.principal))
    raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  if (key === PERSON_ONLY || key === "agents.turn_on") raise(ctx, "validation.field_locked", "That is set when the task is made, and never changed.", { field: key });
  if (
    key === BATON_OWNER &&
    !isTrustedService(ctx.principal) &&
    !(
      ctx.principal.kind === "person" &&
      ctx.actingFor === undefined &&
      t.workingNotes[BATON_OWNER] === ctx.principal.id
    )
  )
    raise(ctx, "validation.field_locked", "Only the person it names, or the server, removes that.", { field: key });
  if (key === BATON_WAITING && !isTrustedService(ctx.principal))
    raise(ctx, "validation.field_locked", "Only the server removes that.", { field: key });
  mustMayNote(ctx, t);
  guardHeldWords(ctx, t);
  guardAwayNote(ctx, key);
  if (key in t.workingNotes) {
    const rest = { ...t.workingNotes };
    delete rest[key];
    t.workingNotes = rest;
    touchAndTell(
      ctx,
      ctx.db,
      "task.note_set",
      t,
      { key, by: ctx.principal.id },
      { type: "note_set", by: ctx.principal.id },
    );
  }
  return { task: out(ctx, t) };
}

function linkTarget(ctx: TasksCtx, input: In): { kind: "record" | "file"; id: string } {
  const hasRecord = nonEmpty(input.recordId),
    hasFile = nonEmpty(input.fileId);
  if (hasRecord === hasFile)
    raise(ctx, "validation.bad_input", "Give a record or a file, not both and not neither.", {
      errors: ["/recordId or /fileId: exactly one"],
    });
  return hasRecord ? { kind: "record", id: input.recordId as string } : { kind: "file", id: input.fileId as string };
}
export async function linksAdd(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  mustEdit(ctx, t, "link to it");
  guardHeldWords(ctx, t);
  const l = linkTarget(ctx, input);
  const by = ctx.principal.id;
  if (l.kind === "record") {
    if (t.recordId === l.id) return { task: out(ctx, t) };
    const prev = t.recordId;
    t.recordId = l.id;
    together(ctx, () => {
      touch(ctx, ctx.db, t);
      if (prev !== undefined)
        emitTask(
          ctx,
          ctx.db,
          "task.link_changed",
          t,
          { op: "removed", linkKind: "record", linkId: prev },
          { type: "link_removed", by },
        );
      emitTask(
        ctx,
        ctx.db,
        "task.link_changed",
        t,
        { op: "added", linkKind: "record", linkId: l.id },
        { type: "link_added", by },
      );
    });
  } else {
    if (t.fileIds.includes(l.id)) return { task: out(ctx, t) };
    t.fileIds = [...t.fileIds, l.id];
    touchAndTell(
      ctx,
      ctx.db,
      "task.link_changed",
      t,
      { op: "added", linkKind: "file", linkId: l.id },
      { type: "link_added", by },
    );
  }
  return { task: out(ctx, t) };
}
export async function linksRemove(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  mustEdit(ctx, t, "remove a link");
  guardHeldWords(ctx, t);
  const l = linkTarget(ctx, input);
  const by = ctx.principal.id;
  if (l.kind === "record") {
    if (t.recordId !== l.id) return { task: out(ctx, t) };
    delete t.recordId;
  } else {
    if (!t.fileIds.includes(l.id)) return { task: out(ctx, t) };
    t.fileIds = t.fileIds.filter((f) => f !== l.id);
  }
  touchAndTell(
    ctx,
    ctx.db,
    "task.link_changed",
    t,
    { op: "removed", linkKind: l.kind, linkId: l.id },
    { type: "link_removed", by },
  );
  return { task: out(ctx, t) };
}

export async function dependenciesAdd(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  mustEdit(ctx, t, "make it wait on another task");
  guardHeldWords(ctx, t);
  const dep = String(input.dependsOnId);
  if (dep === t.id)
    raise(ctx, "validation.precondition_failed", "A task cannot wait on itself.", { reason: "self_dependency" });
  if (!t.dependsOn.includes(dep) && !namedTask(ctx, dep))
    raise(ctx, "validation.precondition_failed", "The task it would wait on does not exist.", {
      reason: "dependency_missing",
      taskId: dep,
    });
  if (t.dependsOn.includes(dep)) return { task: out(ctx, t) };
  if (reachable(ctx.db, dep, t.id))
    raise(ctx, "validation.precondition_failed", "That would make two tasks wait on each other.", {
      reason: "dependency_cycle",
    });
  // the question said that the request is held back, so a person's yes to exactly this call counts
  if (!(ctx.callerCap === "gate.release" && ctx.approvedBy?.startsWith("usr_"))) checkHides(ctx, t.id);
  t.dependsOn = [...t.dependsOn, dep];
  touchAndTell(
    ctx,
    ctx.db,
    "task.link_changed",
    t,
    { op: "added", linkKind: "dependency", linkId: dep },
    { type: "link_added", by: ctx.principal.id },
  );
  return { task: out(ctx, t) };
}
export async function dependenciesRemove(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  mustEdit(ctx, t, "stop it waiting");
  guardHeldWords(ctx, t);
  const dep = String(input.dependsOnId);
  if (t.dependsOn.includes(dep)) {
    t.dependsOn = t.dependsOn.filter((d) => d !== dep);
    touchAndTell(
      ctx,
      ctx.db,
      "task.link_changed",
      t,
      { op: "removed", linkKind: "dependency", linkId: dep },
      { type: "link_removed", by: ctx.principal.id },
    );
  }
  return { task: out(ctx, t) };
}

export async function history(ctx: TasksCtx, input: In): Promise<unknown> {
  const t = getTask(ctx, input.taskId);
  if (!visibleTo(ctx, t)) raise(ctx, "permission.not_found", "That task is not available.");
  const p = page(historyOf(ctx.db, t.id), input.cursor, input.limit);
  const entries = knowsWords(ctx, t) ? p.rows : p.rows.map(({ note: _note, ...e }) => e);
  return clean({ entries, next: p.next, total: p.total });
}

/** The notes that are lists. Two writers changing one do not clash: both changes are kept (the page does the same for people, conflict.ts). */
const LIST_NOTES: ReadonlySet<string> = new Set(["done_means", "done_ticks"]);
const listOf = (v: string | undefined): unknown[] => {
  try {
    const x = JSON.parse(v ?? "[]") as unknown;
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
};
/** The note as it becomes when the writer changed it from `base` to `mine` while it became `current`: the other change and the writer's, together. */
export function mergeList(base: string | undefined, mine: string, current: string | undefined): string {
  const b = listOf(base),
    m = listOf(mine),
    c = listOf(current);
  const has = (xs: unknown[], x: unknown): boolean => xs.some((y) => JSON.stringify(y) === JSON.stringify(x));
  const added = m.filter((x) => !has(b, x)),
    removed = b.filter((x) => !has(m, x));
  return JSON.stringify([...c.filter((x) => !has(removed, x)), ...added.filter((x) => !has(c, x))]);
}
