// (host/tests/invoke.* import this file)
// The capability invoke pipeline (ARCH 4.4). Every call, from HTTP, MCP, the agent engine, an automation step or another handler (ctx.call), goes through here.
//   1 resolve  2 validate  3 idempotency  4 rate limit  5 authorize (+ Gate)  6 handler  7 commit (events, audit)  8 publish
// MOVING INTO THE KERNEL (DESIGN-kernel 0.6): the pure pieces are in kernel/src/door (the gate rule, the rate limiter). What is left here, and why: the pipeline itself (createInvoke) reads
// types from packages/contracts (the kernel may not import them), ids, errors and resource binding from host/src/routes and host/src/ids.ts, and the read gate and call-secret notes from
// host/src/seams. Each of those moves first (contract types into the kernel's own door types, the error shapes and resource binding as pure modules), then createInvoke follows.
// Everything the pipeline needs from outside is a port in InvokeDeps, so the same code runs against the real kernel (authorize, LogClient idempotency, tx) and against fakes in tests.
// Errors leave as HostError (a shaped VyreError with its HTTP status); nothing here throws a raw exception to a caller.
import { LENT_CALLS } from "../../lib/lent-folder.ts";
import { NOT_IN_PLAN } from "../../lib/chat-mode.ts";
import { sha256Hex } from "../../kernel/src/log/hash.ts";
import { givesPlaces, placesTurn } from "../../lib/places-turn.ts";
import { ARRIVALS, savesFromLink } from "../../lib/outside.ts";
import {
  AGENT_AND_PERSON_LACK_ROLE_LINE,
  AGENT_LACKS_CONNECTORS_LINE,
  AGENT_LACKS_ROLE_LINE,
  PERSON_LACKS_ONLY_ROLE_LINE,
  PERSON_LACKS_ROLE_LINE,
  roleLine,
} from "../../lib/vault-lines.ts";
import { formatHlc, tickHlc } from "../../lib/hlc.ts";
import type { Hlc } from "../../lib/hlc.ts";
import { mintId } from "../../lib/ids.ts";
import { ARCHIVED_LINE, ARCHIVED_REASON } from "../../lib/archived-line.ts";
import type { ArchivedGuard } from "./daemon/archived-guard.ts";
import type { GoalGuard } from "./daemon/goal-guard.ts";
import { heldChange, taskShared } from "./gateway/task-shared.ts";
import { GONE_SINCE, lostSight } from "./gateway/yes-still.ts";
import { mayBeAsked, plainPost } from "./gateway/chat-words.ts";
import { carried } from "./gateway/carried-words.ts";
import type { CarriedYeses } from "./gateway/carried-yes.ts";
import { STEP_SHUT, stepWordsShut } from "./gateway/step-words.ts";
import { goalLand, wordsLand } from "./gateway/words-land.ts";
import type { GoalHeld } from "./gateway/words-land.ts";
import type { WordsLand } from "../../lib/closed-words.ts";
import { goalsNow } from "./seams/answer-kept.ts";
import { readPlace } from "./seams/answer-reads.ts";
import { showsGoal } from "./seams/goal-shown.ts"; // standard-ok: five repairs since beta 32 grow this file by 41 lines, one over the limit of 40; split it after the release
import { ownGoals } from "./seams/own-goal.ts";
import { backIntoGoal, lookBrings, onlyFromLook, onlyItsName, type OwnLook } from "./seams/own-look.ts";
import { asName } from "./seams/answer-names.ts";
import { isMail } from "./seams/mail-closed.ts";
import { automationAnswers, backInto } from "./gateway/automation-words.ts";
import type { SavedAutomation } from "./gateway/automation-words.ts";
import { ANSWERED, CHECKED, GUEST_ANSWERED } from "./gateway/words-answered.ts";
import { handsOn } from "./gateway/handed-on.ts";
import type { HandedOn } from "./gateway/handed-on.ts";
import { ONLY_ITS_OWNER_OPENS } from "../../lib/site-live-words.ts";
import { accessGate, changesWhoOpens, letIn, liveAct, liveForOthers, pageForOne, putsLive } from "./gateway/gives-access.ts";
import type { TaskShared, WordsVerdict } from "./gateway/task-shared.ts";
import type { PageFilesGuard } from "./daemon/page-files-guard.ts";
import { asksForItself, asksOwnSetting } from "./daemon/own-settings.ts";
import { asksForTable } from "./daemon/table-rules.ts";
import { INVITE_ASK, asksForInvite } from "./daemon/invite-rules.ts";
import { HOST_REPLAYS, isHostOwnService, isHostService } from "../../lib/trust.ts";
import { NO_RUN, notThere } from "./gateway/not-there.ts";
import { notOpen } from "../../lib/closed-words.ts";
import { notFoundLine } from "../../lib/words/errors.ts";
import { ANSWERS_ITSELF, hideUnseen, mayNameNothing } from "./gateway/unseen-ids.ts";
import type { Named, Sight, Unseen } from "./gateway/unseen-ids.ts";
import type { Defs } from "../../packages/contracts/src/jsonschema.ts";
import { mintEventId } from "./ids.ts";
import { clearKey, createRateLimiter, gateMissing, readOnlyHttp } from "../../kernel/src/door/index.ts";
import type { RateLimiter } from "../../kernel/src/door/index.ts";
import { withoutDownloadLinks } from "./stored-links.ts";
import { isMarkedNoEffect, NoEffect, noEffect, sayNothingLeft } from "../../kernel/src/idempotency/index.ts";
export { NoEffect };
import type { OwedCall, OwedEvents } from "./daemon/owed-events.ts";
import { handOnToNamed, NOTES_ITSELF, ONLY_FINE, notePlaces, noteReads, noteLeftOut, takeFallback } from "./seams/answer-reads.ts";
import { counted, givenTo, noneFound, withoutClosed } from "./seams/answer-names.ts";
import { MOST_ROWS, openPages, PAGED } from "./seams/open-pages.ts";
import { stableJson } from "../../lib/stuck-rule.ts";
import { LISTS_THREADS, LOOKS_UP_MAIL, NEWEST, hitUnseen, lookedUp, mailForAll, threadsForAll } from "./seams/shared-mail.ts";
import { CHANGE_TELLS, COUNT_PAGE, NOT_IN_THIS_CHAT, OWN_REPORTS, REPORT_REFUSED, asksFor, contentIn, countLeft, holdsContent, isWholeMail, namedIn, opensContent, refusalStands, reportOf, saidIn, tellsOf, wholeMail } from "./seams/shared-open.ts";
import type { Decision as KernelDecision, Req as AuthReq, ResourceRef, ResourceRow } from "../../kernel/src/authorize/index.ts";
import type { EventEnvelope } from "../../packages/contracts/src/envelope.ts";
import type { CallOpts, Ctx, Decision, EmitOpts, FieldsRef, Logger, StepRead, StepRef } from "../../packages/contracts/src/ctx.ts";
import type { CapabilityDef, CapName, ErrorCode, EventName, TraceContext } from "../../packages/contracts/src/types.ts";
import type { AgentGate, OpenedBy } from "./seams/agent-read.ts";
import type { TextSource, TextWrite } from "./seams/text-source.ts";
import {
  BindingError,
  OUTSIDE_AGENT_LINE,
  SELF_BINDING_LINE,
  isSelfBound,
  resolveResource,
  selfAuditNote,
  selfTarget,
} from "./routes/resource.ts";
import { auditTargets } from "./routes/audit-targets.ts";
import { SAME_FOR_ANY_READER } from "./same-for-readers.ts";
import type { AuditTarget } from "./routes/audit-targets.ts";
import { redact } from "../../lib/hooks.ts";
import { callSecretsOf, forgetCallSecrets, noteCallSecret } from "./call-secrets.ts";
export { noteCallSecret };
import { whoIsAsked } from "./askable.ts";
import { RUNS_AS_PERSON } from "./runs-as-person.ts";
import { codeForReason, fail, HostError, toVyreError } from "./routes/errors.ts";
import type { ResourceRegistrar } from "./gateway/resources.ts";
import type { PrincipalRegistrar } from "./gateway/principals.ts";
import { terminalRefuses } from "./terminal-refuse.ts";
import type { SharedSeat } from "../../lib/seat.ts";
import { shareInstead } from "../../lib/share-instead.ts";

export { HostError, VyreErr, fail, makeError } from "./routes/errors.ts";

export const MAX_DEPTH = 8;
/** An id that names no project: what a project the caller may not view is answered as. */
const NO_PROJECT = "prj_00000000000000000000000000";
/** An id of the same kind that names nothing. */
const noneLike = (id: string): string => id.slice(0, id.indexOf("_") + 1) + "0".repeat(26);

export type Handler = (ctx: Ctx, input: any) => Promise<unknown> | unknown;

export interface CapIndex {
  get(name: string, v?: number): CapabilityDef | undefined;
}
/** What a Vault name or handle that names nothing the caller may use answers, hidden or missing alike. */
export const NO_SUCH_ITEM = "There is no Vault item by that name that you can use. Check the name, or ask for the key.";

// The door's pure pieces live in the kernel (kernel/src/door); the host imports them and keeps the names it always exported.
export { gateMissing, createRateLimiter };

/** Latest version when `v` is omitted. */
export function indexCapabilities(caps: readonly CapabilityDef[]): CapIndex {
  const m = new Map<string, CapabilityDef>(),
    latest = new Map<string, CapabilityDef>();
  for (const c of caps) {
    const bad = gateMissing(c);
    if (bad) throw new Error(`capability ${c.name}: ${bad}`);
    m.set(`${c.name}@${c.v}`, c);
    const l = latest.get(c.name);
    if (!l || c.v > l.v) latest.set(c.name, c);
  }
  return { get: (name, v) => (v === undefined ? latest.get(name) : m.get(`${name}@${v}`)) };
}

export interface PrincipalSeed {
  kind: Ctx["principal"]["kind"];
  id: string;
}
/** What the caller knows before the pipeline starts: who, for whom, where from. */
export interface CtxSeed {
  /** made through CallOpts.asCaller, or resumed by gate.release after a yes: the capability sees ctx.forwarded (only that one call; its own nested calls are ordinary) */
  forwarded?: boolean | undefined;
  sessionId?: string | undefined;
  previewToken?: string | undefined;
  space: string;
  principal: PrincipalSeed;
  actingFor?: string | undefined;
  trace?: TraceContext | undefined;
  run?: string | undefined;
  thread?: string | undefined;
  /** The chat whose agent is given the answer, when the engine reads as a person or as the server to build a turn. Set only by the engine; it follows no nested call. */
  into?: string | undefined;
  /** The things this call's words were made from (CallOpts.madeFrom): what it makes takes over their label. */
  madeFrom?: readonly string[] | undefined;
  /** The chat whose folder the agent is saving back, when the engine writes for it: only the folder is taken from it (lentFolder), it is not the call's thread. Set only by the engine. */
  folderChat?: string | undefined;
  /** The chat the words were written in, when the engine posts them for an agent. It only says where text came from; it opens nothing and is not the call's thread. Set only by the engine. */
  from?: string | undefined;
  /** The call that brought a stranger's words in, for itself and everything it calls on the way (lib/outside.ts ARRIVALS). It only labels; it opens nothing. Set only by the pipeline. */
  outside?: string | undefined;
  /** why the engine started the turn this call is made in (message, wake, resume, interrupt, handoff); set only by the tool layer, from the engine's own record */
  turn?:
    | { kind: string; row?: number | undefined; messageId?: string | undefined; authorKind?: string | undefined; authorId?: string | undefined }
    | undefined;
  origin?: string | undefined;
  depth?: number | undefined;
  /** the capability whose handler made this nested call (set only by ctx.call, never by a caller): a host call one module's path alone may make checks it (consumers.ts MODULE_PATH_CALL) */
  callerCap?: string | undefined;
  /** the module that owns the capability named in callerCap, from the registry the host loaded (set only by ctx.call): a name can be declared by an app a Space installs, the module id cannot be chosen by it */
  callerModule?: string | undefined;
  device?: string | undefined;
  /** AI provider of the active model when the result goes to one (label vs provider, 4.5) */
  provider?: string | undefined;
  /** A key of the Space paid for this agent's turn, not the person it acts for. Set only by the engine's post, so a chat never says the reply was on their account. */
  sharedKey?: boolean | undefined;
  /** The engine's own post of an agent's turn (Ctx.enginePost). Set only by the engine seam and the daemon's own lines; the pipeline gives it to that one call. */
  enginePost?: Ctx["enginePost"] | undefined;
  /** an approval token for exactly this payload, from the Gate resume path */
  approval?: string | undefined;
  /** The yes a scheduled job carries (ctx.schedule on an approved call). Set only by the schedule runner; the Gate honours it only while what was read still stands. */
  laterYes?: string | undefined;
  /** ScheduleSeed.yesFor, set by the pipeline on an approved call */
  yesFor?: ((cap: string, input: unknown) => Promise<string | undefined>) | undefined;
  /** The person who pressed yes on a held call that now runs (the releaser of the hold), never the caller it runs as. Set only on the Gate resume path. */
  approvedBy?: string | undefined;
  /** What the install card of the approved Kit lists (lib/kit-card.ts): set by the pipeline on the calls a person-approved Kit's handler makes, never by a caller. */
  approvedCard?: readonly string[] | undefined;
  /** contract version; latest when omitted */
  v?: number | undefined;
  /**
   * Gate acts already settled by a call further up this chain (set only by ctx.call, never by a caller): a handler runs only after its own Gate cleared (approved, or no Gate applied),
   * so the provider calls it makes for the same act are part of that one approval. The Gate hook reads this (host/src/daemon/gate-nesting.ts).
   */
  clearedActs?: readonly string[] | undefined;
  /** caller class resolved by the gateway: 'anonymous' and 'pending' callers skip authorize (the capability declares `caller`) */
  preAuth?: boolean | undefined;
  /** The engine is taking the turn's own account key: set only in engine-session.ts. The value goes into the provider request and no model reads it, so a label an earlier version put on the key marks nothing. */
  keyTake?: boolean | undefined;
  /** The server is opening the key of a connected app for a call the agent may make: set only by ctx.call, for the one fill the app itself asked for (InvokeDeps.opensForApp). The agent never gets the key. */
  appKey?: boolean | undefined;
  /** set by a caller that wants the Gate to hold only on an explicit rule (a step with Ask before sending Off); it follows every nested call */
  gateMode?: "admin_only" | undefined;
  /** the automation step this call is, set by steps-core through CallOpts: an outward act needs a grant for it, whoever the Run runs as; it follows every nested call */
  step?: StepRef | undefined;
  /** the step's mark for one act however often it is tried (StepRef.once), only on the call the step makes itself; set only by ctx.call */
  once?: string | undefined;
  /** whose word the step is (StepRef.word), only on the call the step makes itself; set only by ctx.call */
  stepWord?: StepRef["word"] | undefined;
  /** Ask first (chat mode): a call that changes or sends something is parked for a yes before its handler runs. Set only by the tool session of a chat in Ask first mode; it follows no nested call. */
  askFirst?: boolean | undefined;
  /** The chat's mode, set only by the tool session of a chat. In Auto a grant from the person's own message can lift a default hold (host/src/daemon/gate-hook.ts). */
  chatMode?: "auto" | "ask" | "plan" | "never" | undefined;
  /** This tool waits in Ask first and stops in Plan: the pipeline reads the chat's mode again at the moment of the act, so a change of mode during a turn counts at once. */
  askable?: boolean | undefined;
  /** A local tool's hard rule asked (a delete outside work/): no Always allow lets this through. */
  mustAsk?: boolean | undefined;
  /** Every call of this caller goes on the audit log, whatever the capability says. Set only by the MCP door for an outside agent; it follows no nested call. */
  auditAll?: boolean | undefined;
  /**
   * Ask the person (docs/ask-the-person.md). Set only by the MCP door for an outside agent; it follows no nested call. A call the agent may not make itself is parked for the person it acts for, when that
   * person's own access allows it, and on their yes runs as them, once, with exactly this input. 'always': a person-only tool, never run as the agent. 'if_refused': only when the agent's own role lacks it.
   * Nothing is widened: the agent gets no role and no grant, and the person's access is checked again when the call runs.
   */
  askPerson?: "always" | "if_refused" | undefined;
  /**
   * The setup grant (owner ruling 3 Nov): the person gave this outside agent "Act for me, including setup", and the MCP door found the capability in its scope. Where an ask would park, the call runs as
   * that person instead, without a card: their own access decides, now; an audit row says which agent did it for whom under the grant. Never for an outward act. Set only by the MCP door, with askPerson.
   */
  setupGrant?: boolean | undefined;
  /** Set only by the tool layer of an agent's turn: which tool made this call, whether it was the first call to that tool in the turn, and whether the last call to that tool was refused for its input (so this one is its retry). The log row of a refused call carries the first two; a retry that works leaves a row of its own. */
  callMeta?: { tool: string; first: boolean; afterReject?: boolean } | undefined;
  /** The agent a call runs for when it runs as a person (the setup grant reruns an outside agent's call as the person): the read gate (seams/agent-read.ts) still treats it as the agent's. */
  forAgent?: string | undefined;
  /** A line the card of this call carries (one matter, one agent). Set by the door only. */
  cardNote?: string | undefined;
  /** Set only by the tool layer of an agent's turn: this read is its own look at the version of a thing before that change, and the agent does not get the answer (seams/own-look.ts). */
  ownLook?: OwnLook | undefined;
  /** Set only by the tool layer: the look it made for this change, the same object. */
  lookedFirst?: OwnLook | undefined;
  /** Where what an agent from outside has read is kept (seams/answer-reads.ts). Set only by the MCP door; the calls inside its call keep it. */
  readIn?: string | undefined;
  /** This call waits for the person because it shows words from something not everybody who gets them may open: the card says so. */
  closedWords?: boolean | undefined;
  /** The person who allowed this held call on a card that warned it may carry words not everyone can open. */
  yesToWords?: string | undefined;
  /** With `yesToWords`, for a new task: the agent that wrote the words (modules/tasks/handlers/read-words.ts). */
  wordsBy?: string | undefined;
  /** The question about this call must say that its words come from something not everyone may open. */
  carriesClosed?: boolean | undefined;
  /** The facts from memory that brought that question, as it names them. */
  closedFacts?: readonly string[] | undefined;
  /** What the person is asked, when the action's own words do not say it: who will read a Forum post. Set only by the pipeline. */
  askWhat?: string | undefined;
  /** The door checked this agent's Forum post against everyone who will read it. */
  postsWide?: boolean | undefined;
  /** The agent that asked for a call a person said yes to (the held row names it): the read gate still treats what the call opens as the agent's. */
  askedBy?: string | undefined;
  /** What the action that made this call does: read, write or outward. Set only by ctx.call. */
  callerEffects?: string | undefined;
}

export interface AuditRow {
  class: "allow" | "deny" | "hold";
  cap: string;
  v: number;
  principal: string;
  actingFor?: string | undefined;
  decisionId: string;
  reason: string;
  resource: ResourceRef | null;
  traceId: string;
  spanId: string;
  at: number;
  risk: CapabilityDef["risk"];
  /** Whitelisted object identifiers for Activity views; never request/response bodies. */
  targets?: AuditTarget[];
  /** A self-bound call: the place it really reached (routes/resource.ts selfAuditNote), kept beside the bound resource. */
  where?: string;
}
/**
 * Does the server make this call purely for itself: its own service, the first call of a chain, and nobody and nothing behind it. A call that carries a person, an agent, a chat, a Run, a step, a session or a
 * stranger's words is theirs, also when the server's own service makes it.
 */
export const forItself = (seed: CtxSeed): boolean =>
  isHostOwnService(seed.principal) &&
  (seed.depth ?? 0) === 0 &&
  !seed.forwarded &&
  [seed.actingFor, seed.forAgent, seed.thread, seed.from, seed.run, seed.step, seed.outside, seed.sessionId, seed.device, seed.callerCap, seed.approval, seed.laterYes, seed.turn].every((x) => x === undefined);
/** The step for a call further down: its mark and whose word it is are for the one call the step makes itself. */
const withoutOnce = (step: StepRef | undefined): StepRef | undefined => {
  if (step?.once === undefined && step?.word === undefined) return step;
  const { once: _once, word: _word, ...rest } = step;
  return rest;
};
/** The agent behind a step of an automation: the one that filled it in, else the one that wrote it. The call itself runs as a person or a service. */
const stepAgent = (seed: CtxSeed): string | undefined => seed.step?.chosen?.agentId ?? seed.step?.wrote?.agentId;
/** The action that made this call on its way, for the read gate. A step of an automation and a call somebody said yes to were asked for themselves. */
const openedBy = (seed: CtxSeed, depth: number, approved: boolean): OpenedBy | undefined =>
  depth === 0 || approved || seed.callerModule === "steps-core"
    ? undefined
    : { module: seed.callerModule ?? "", effects: seed.callerEffects ?? "write" };
/** The chat of a call an agent makes, one from outside that acts as its person too. */
const agentChat = (seed: CtxSeed): string | undefined =>
  seed.principal.kind === "agent" || seed.origin === "mcp" ? seed.thread : undefined;
/** The call as one its person is asked about, never run ahead of their yes: it shows words from something not everybody who gets them may open. */
const CLOSED_TO_ASKER = "Something you used here is closed to the person you work for now, so this was not saved. Tell them that in your answer, without its words. A new chat starts clean.";
/** The call of an agent, run as the person it acts for after their yes; what the agent is stays noted. */
const asItsPerson = (seed: CtxSeed): CtxSeed => ({
  ...seed,
  principal: { kind: "person", id: seed.actingFor! },
  actingFor: undefined,
  askPerson: undefined,
  setupGrant: undefined,
  askFirst: undefined,
  askable: undefined,
  chatMode: undefined,
  auditAll: true,
  forAgent: seed.principal.id,
});
const askAboutWords = (seed: CtxSeed): CtxSeed => ({ ...seed, askPerson: "always", setupGrant: undefined, closedWords: true });
/** What others read an agent's words in: the setup grant does not write there for one that has read something closed. */
const KEEPS_WORDS = /^(tasks|automations|templates|chat|threads|channels|forum|projects|records|journeys|skills)\./;
/** Was an agent from outside refused for such words, and are they its person's to give (lib/closed-words.ts closedDetails)? */
const asksAboutWords = (cap: string, seed: CtxSeed, details: unknown): boolean =>
  seed.principal.kind === "agent" && (seed.readIn !== undefined || cap.startsWith("memory.") || (cap === "tasks.create" && seed.chatMode !== "never" && (details as { taskOffer?: unknown } | undefined)?.taskOffer === true)) && seed.approval === undefined && seed.closedWords !== true &&
  (details as { reason?: unknown; mayAsk?: unknown } | undefined)?.reason === "not_open_to_everyone" && (details as { mayAsk?: unknown }).mayAsk === true;
/** An agent that may not hand in for what it read never can: whatever waits for that hand-in is ended. */
const refusedHandIn = (cap: string, input: unknown, seed: CtxSeed, details: unknown): string | undefined => {
  const taskId = (input as { taskId?: unknown } | null)?.taskId;
  const reason = (details as { reason?: unknown } | undefined)?.reason;
  return cap === "tasks.submit" && seed.principal.kind === "agent" && reason === "not_open_to_everyone" && typeof taskId === "string" ? taskId : undefined;
};
/** A refusal from a call inside another one. The outer call may have saved something by then, and a yes would run it from the start again: so this one is a plain refusal, and nobody is asked. */
function refusedInside(e: unknown): unknown {
  const error = (e as { error?: { details?: Record<string, unknown> } } | null)?.error;
  if (error?.details?.["mayAsk"] !== undefined) error.details = { ...error.details, mayAsk: undefined, taskOffer: undefined };
  return e;
}
/** An agent sent a request again and got back the "waiting for a person" kept from the first time. When that question was answered or taken back since, nobody can answer it any more: the agent hears so and goes on. What the call gave back is not repeated here, for some of it is for the person only. */
function stillAsked(end: "approved" | "closed" | undefined, taskId: string, cap: string, traceId: string): void {
  if (end === undefined) return;
  throw fail("validation.precondition_failed", traceId, {
    message:
      end === "approved"
        ? "A person allowed this already. It is not done twice."
        : "This question is closed without a yes: a person said no, or it was taken back. Nothing was done. If the person wants it now, ask again with a new idempotencyKey.",
    details: { reason: end === "approved" ? "already_done" : "already_closed", taskId, cap },
  });
}
/** One atomic commit: the events a handler emitted plus its audit row (ARCH 4.4 step 7). Returns the events as stored (seq set). */
export interface CommitBatch {
  cap: string;
  v: number;
  principal: string;
  events: EventEnvelope[];
  audit: AuditRow | null;
  /** The chat an agent made the change in. For the listeners of the change only (daemon/event-chats.ts); it is never written to the log. */
  thread?: string | undefined;
  /** The agent behind the change (none is named for an app from outside that acts as its person), whom it works for, where what it reads is kept, and what it asked. Not written to the log either. `direct`: it made this very call itself. */
  by?: { agent: string | undefined; asker: string; place: string | undefined; direct: boolean; input: unknown } | undefined;
}

export interface SpanRecord {
  traceId: string;
  spanId: string;
  parent?: string | undefined;
  name: string;
  cap: string;
  startedAt: number;
  ms: number;
  status: "ok" | "held" | "denied" | "error";
  code?: string | undefined;
  /** who called, so a log can tell one person's repeated reads from another's */
  principal?: string | undefined;
}

export interface GateHook {
  /** Does a Gate apply to this call (capability `gate` with its `when`)? Null lets the call through. */
  applies(cap: CapabilityDef, input: unknown, seed: CtxSeed): { act: string } | null | Promise<{ act: string } | null>;
  /** Throws for a call that a person's yes could not make work, so it is refused before anybody is asked (daemon/hide-refusal.ts). */
  refuses?(cap: string, input: unknown, seed: CtxSeed): Promise<void>;
  /** Did this call's Gate apply to this very input (its `when` held)? A call whose `when` was false settled nothing, so the calls its handler makes are not cleared by it. Absent: assume it did. */
  whenApplied?(input: unknown): boolean;
  /** Does this very call let somebody in or open something, whatever yes there is for it? Looks only. */
  givesAccess?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<boolean>;
  /** Who a rule has say yes to the agent's act, when that is somebody else than this person: the person's own yes must not stand in for theirs. Null: the person's yes is enough. */
  othersDecide?(act: string, agent: CtxSeed["principal"], person: string): Promise<string | null>;
  /** What the card the approver saw lists, for a capability whose approval covers the code steps its card names (a Kit). Absent or undefined: none. */
  cardOf?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<readonly string[] | undefined>;
  /** Held with the call's own act ("approve" when it names none): an agent giving access, or keeping words for later, in a thread an Automation's outside-started Run marked (lib/automation-content.ts). Top-level calls only. */
  fromAutomationContent?(cap: CapabilityDef, seed: CtxSeed, input: unknown): Promise<boolean>;
  /** Before a call that brings outside words into an agent's chat runs, at any depth: the chat is marked. It throws when it cannot, and then the call does not run (kernel law 6). */
  beforeOutside?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<void>;
  /** The same mark for a search, which only knows after it ran whether it brought words in (lib/outside.ts). At any depth; it throws when it cannot, and then the answer is not given. */
  afterOutside?(cap: CapabilityDef, input: unknown, output: unknown, seed: CtxSeed): Promise<void>;
  /** A call the Gate let through on a person's yes failed before it went out: the yes goes back for a corrected retry. */
  giveBack?(input: unknown): Promise<void>;
  /** An approved call is putting itself off: what to keep with the job so the same yes still counts when it runs. */
  keepYes?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<string | undefined>;
  /** Does the yes a scheduled job carries cover this call: the same input and caller, and nothing the person read has changed? */
  yesStands?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<boolean>;
  /** Does a standing order of the person in this chat name every address this send goes to (the rule Never ask sends by)? Looks only. */
  said?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<boolean>;
  /** One matter, one agent (lib/matter.ts): null for a call that sends nothing or comes from no agent. `peek` only looks; `yes` takes it although somebody else wrote lately. */
  matter?: {
    take(cap: string, input: unknown, seed: CtxSeed, o: { depth: number; yes?: boolean; peek?: boolean }): Promise<{ result: "ok" | "asks" | "taken"; attempt?: string; words?: string } | null>;
    settle(attempt: string, outcome: "sent" | "free" | "waiting" | "dropped", seed: CtxSeed, taskId?: string): Promise<void>;
  };
  /** Park the call as an approval task (4.6) and return its ids. `runAs: "person"`: an agent asked the person it acts for (CtxSeed.askPerson); the hold runs as that person, and only they approve it. */
  park(a: {
    cap: CapabilityDef;
    input: unknown;
    seed: CtxSeed;
    act: string;
    decisionId: string;
    traceId: string;
    runAs?: "person" | undefined;
    /** the card says what the call does, by name, though it runs as the person */
    named?: boolean;
  }): Promise<{ taskId: string; runId?: string }>;
  /** Under Never ask this call was refused where Auto would have waited: it goes on the person's list of what was left undone. */
  left?(a: { cap: CapabilityDef; input: unknown; seed: CtxSeed; act: string }): Promise<void>;
  /** An agent's call went through, at any depth: a line it had on that list leaves. */
  notLeft?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<void>;
  /**
   * Who a resumed call runs as: exactly the ask-time caller, whom it acted for, and its run and thread, read from the held row the token names. Never the approver's. Null refuses the resume.
   * Without this method a call carrying onBehalfOf is refused.
   */
  resume?(a: { token: string; onBehalfOf: string; cap: CapabilityDef; input: unknown }): Promise<{
    principal: PrincipalSeed;
    actingFor?: string | undefined;
    run?: string | undefined;
    thread?: string | undefined;
    askedBy?: string | undefined;
    once?: string | undefined;
    closedWords?: boolean | undefined;
  } | null>;
  /** How the question with this task ended: "approved", or "closed" for a no, a timeout or a drop. Undefined while it is open, or when there is none. */
  answered?(taskId: string): "approved" | "closed" | undefined;
  /** Is the approval token valid for exactly this call? */
  verify(token: string, a: { cap: CapabilityDef; input: unknown; seed: CtxSeed }): boolean;
  /** The chat's mode right now, for this person: the strictest of the thread and the threads above it, read at act time. Undefined when there is no such chat. */
  mode?(thread: string, person?: string): "auto" | "ask" | "plan" | "never" | undefined;
  /** Does an Always allow rule let this call past Ask first? Read at act time. */
  allowed?(cap: CapabilityDef, input: unknown, seed: CtxSeed): Promise<boolean>;
  /** A call finished and its answer goes to a model: if it brought outside words into the turn, the Gate marks the thread (chat design, hole 2). */
  /** `startedAt`: when the call began, so a thread the call made can be told from one it only named. */
  seen?(cap: CapabilityDef, input: unknown, output: unknown, seed: CtxSeed, startedAt?: number): Promise<void>;
}

/** The reason a step's outward act was refused on a computer that does not hold the schedule lease now; the Run waits for the one that does (modules/runs). */
export const NOT_SCHEDULING_COMPUTER = "not_scheduling_computer";

export interface InvokeDeps {
  /** Strings that must not reach a log line (the process's current secrets); an unexpected error's message and stack are scrubbed of them. */
  secrets?(): readonly string[];
  /** An unexpected error (a handler threw something that is not a shaped error): its message and stack, scrubbed, with the trace id. Absent: written to the server's own output. */
  onUnexpected?(a: { cap: string; traceId: string; message: string; stack: string }): void;
  /** A Personal Space on several computers: does this computer hold the scheduled-work lease now. Absent: always. */
  scheduledHere?(): boolean;
  /** The Files mutation guard for connector sources (host/src/daemon/connector-source-guard.ts): an extra check on top of normal Files authorization. */
  sourceGuard?: {
    check(a: { cap: string; input: unknown; seed: CtxSeed; now: number }): { key: string; reason: string } | null;
  };
  /** The files behind a page others can read (host/src/daemon/page-files-guard.ts): why an agent's change to them is turned down, or null. */
  pageFiles?: PageFilesGuard;
  /** true when this change must wait for a person's yes, because nobody is watching the agent that asks for it (daemon/computer-guard.ts) */
  unwatched?: (cap: string, seed: CtxSeed) => boolean;
  /** An archived project can only be read (host/src/daemon/archived-guard.ts): the archived project a call would change, or null. */
  archived?: ArchivedGuard;
  /** goals of a project: changing one asks "manage" on the project (daemon/goal-guard.ts) */
  goals?: GoalGuard;
  /** Does the person the agent works for alone read this chat? The server decides; false when it can not be known (seams/own-chat.ts). */
  readAlone?: (seed: CtxSeed, thread: string) => Promise<boolean>;
  /** Would an agent that opens this task, or a place with tasks in it, show somebody words made from something they may not open (gateway/task-shared.ts)? Null: would anything it has read itself, if everybody got it? */
  taskWordsShut?: (shared: TaskShared | null, seed: CtxSeed) => Promise<WordsVerdict>;
  /** May an agent from outside put its words in this chat, after all it has read (gateway/chat-words.ts)? */
  chatWordsShut?: (threadId: string, seed: CtxSeed) => Promise<WordsVerdict>;
  /**
   * May this agent's words go on, after what it read where it works? `closed`: ask about something not everyone in the company may open ("ask": its person may open all of it; "shut": not even they).
   * `guest`: ask about a guest's words read outside the chat `chat`, which counts for agents from outside only. `into`: the words are written into that chat, as speaking in its huddle is.
   */
  /** Who the agent belongs to: the person asked when its work has nobody behind it. */
  agentOwner?: (agentId: string) => string | undefined;
  /** Is something the agent read where it works closed now to the person it works for? Then nothing it writes for them is saved, whatever the action: its answers are held back the same way. */
  shutToAsker?: (seed: CtxSeed) => Promise<boolean>;
  /** May somebody who can open the place these words land in not open what a step's Run read for `person`? (gateway/step-words.ts) */
  stepReadsShut?: (seed: CtxSeed, ask: { person: string; reads: readonly (FieldsRef | StepRead["reads"][number])[]; land: WordsLand | null }) => Promise<boolean>;
  /** `factsOnly`: the action checks by itself what was read, so only the facts from memory are asked about. `inChat`: whoever reads that chat gets the words. `checkedIn`: the action itself refuses, also after a yes, what somebody who reads that chat may not open. `checkedBy`: the same for an action on a task or in memory, by its name. `from`: what goes along with them. */
  carriedWordsShut?: (seed: CtxSeed, ask: { closed: boolean; guest: boolean; chat: string; into?: string; factsOnly?: boolean; inChat?: string; checkedIn?: string; checkedBy?: string; from?: HandedOn; land: WordsLand | null; seen?: readonly string[]; post?: { cap: string; input: unknown; readers?: readonly string[] | null }; input?: unknown; counted?: (keys: readonly string[], words: readonly string[]) => void }) => Promise<WordsVerdict>;
  /** An agent's Forum post that others would read: the post as it will be written, who reads it, and the question for its person. Null: it needs no yes. It throws what the person's own post would be refused with. */
  widerPost?: (seed: CtxSeed, input: unknown) => Promise<{ input: unknown; readers: readonly string[] | null; what?: string } | null>;
  /** The steps of a saved automation and who may open it (gateway/automation-words.ts). Absent in a hand-built pipeline: starting one with words then asks. */
  savedAutomation?: (id: string) => SavedAutomation | undefined;
  /** What to look at to know where the words of a call land: also a page it finds by title, or records by email (daemon/lands-on.ts). Null: not known, so it counts as a place a guest reads. */
  landsOn?: (cap: string, input: unknown, seed: CtxSeed, person: string) => Promise<readonly unknown[] | null>;
  /** Who a site is open to now: private, space, password or public. */
  siteAccess?: (id: string) => string | undefined;
  /** May anybody but this person open the site now? */
  siteOpenToOthers?: (id: string, person: string | undefined) => boolean;
  /** May nobody but this person, and the agent asking, open this page, or this folder of a page? A file shared on its own, or anything not known, is not theirs alone. */
  theirsAlone?: (id: string, person: string, agentId: string) => boolean;
  /** The people a name or a handle can stand for. */
  meant?: (words: string) => readonly string[];
  /** what the agent of a call has read so far: a yes covers these, and a later one asks again */
  carriedReads?: (seed: CtxSeed) => string[];
  /** where the yeses to carried words are kept */
  carriedYeses?: CarriedYeses;
  /** The people in a chat, as one string: a kept yes stops counting when it changes. */
  chatPeople?: (chat: string) => string;
  /** After a call that worked: a file remembers what its writer had read (seams/file-reads.ts). */
  wroteFile?: (cap: string, input: unknown, answer: unknown, by: { agent: string; asker: string; places: string[] } | undefined) => void;
  /** the part of that which is there only because the agent opened this goal */
  onlyOpened?: (seed: CtxSeed, goalId: string) => readonly string[];
  /** everybody who may open this goal now; null while that is not known */
  goalOpeners?: (goalId: string) => readonly string[] | null;
  /** the project and the chat this goal hangs on */
  goalAt?: (goalId: string) => { projectId?: string; threadId?: string };
  /** what a goal hangs on and who its people are: the words of its plan land with them */
  goalHeld?: (goalId: string) => GoalHeld | undefined;
  /** An agent gets the last messages with its order, without reading them by a call: a closed chat it works in counts as read. */
  noteOwnChat?: (seed: CtxSeed) => Promise<void>;
  /** Do people besides this agent's person read the chat? */
  readByOthers?: (seed: CtxSeed, thread: string) => Promise<boolean>;
  /** Which of these may somebody in the chat not open? A list or a search for a chat others read leaves them out (seams/answer-names.ts). Absent in a hand-built pipeline. */
  closedThere?: (asker: string, thread: string, things: { type: string; id: string | null }[]) => Promise<readonly { type: string; id: string | null }[]>;
  /** Does this agent work on the task: is it in one of its slots, or is one of these chats the one the work is done in? Absent: nobody is known to. */
  worksOn?: (taskId: string, agent: string, chats: readonly string[]) => boolean;
  /** Is one of these chats the task's own: the one its work is done in, or the one on its page? Absent: none is known to be. */
  chatIsFor?: (taskId: string, chats: readonly string[]) => boolean;
  /** May everybody in this chat open the goal, automation, run, event or post with this id (seams/shared-open.ts)? */
  namedThere?: (asker: string, thread: string, id: string) => Promise<"open" | "closed" | "gone">;
  /** An agent was refused its hand-in for those words: what waits for it is ended (daemon/hand-in-refused.ts). */
  handInRefused?: (taskId: string, seed: CtxSeed) => Promise<void>;
  /** Does this task, file or folder sit in a project the caller may not view? Then it reads as one that does not exist. */
  inClosedProject?: (id: string, seed: CtxSeed) => boolean;
  /** The read gate (Redaction for AI): what a call an agent is behind may hand back (seams/agent-read.ts). Absent in a hand-built pipeline, as before. */
  agentGate?: AgentGate;
  /** Notes the file a Run is about to open (seams/run-reads.ts). Absent in a hand-built pipeline. */
  runReads?(runId: string, cap: string, input: unknown): Promise<void>;
  /** Notes what a step of a Run was shown, also when a person made it: an agent's Run may have started it and hears how it went (seams/run-looked.ts). It throws when that could not be noted: then the step gets no answer. */
  runShown?(runId: string, cap: string, about: ResourceRef | null, answer: unknown): Promise<void>;
  /** Notes the files and folders a changing step of a Run tells about, before it runs (seams/run-looked.ts). It throws when that could not be noted: then nothing is changed. */
  runTouches?(runId: string, cap: string, input: unknown): Promise<void>;
  /** Where text came from (kernel law 6, seams/text-source.ts): labels what is written after outside words, and marks the chat of an agent that reads it. Absent in a hand-built pipeline. */
  textSource?: TextSource;
  /** The type of a thing access knows, by its id: what a search or a list showed an agent is noted like what it opened (seams/answer-found.ts). Absent in a hand-built pipeline. */
  typeOf?: (id: string) => string | undefined;
  /** What a chat call still has to announce, kept until its commit landed (daemon/owed-events.ts). Absent in a hand-built pipeline. */
  owed?: OwedEvents;
  recordAccess?: {
    facts(cap: string, input: unknown, req: AuthReq, trace: string): Promise<AuthReq>;
    project(cap: string, input: unknown, seed: CtxSeed, output: unknown, trace: string): Promise<() => unknown>;
    collection?(
      cap: string,
      input: unknown,
      seed: CtxSeed,
      req: AuthReq,
      trace: string,
    ): Promise<{ finish(): unknown } | null>;
    /** which fields of one record a reader may see (the rule records.get applies); null when they may not see it */
    fieldGate?(
      reader: { principal: string; actingFor?: string | undefined; provider?: string | undefined },
      type: string,
      recordId: string,
      trace: string,
      labels?: Map<string, Readonly<Record<string, number>>>,
      o?: { deleted?: boolean; settle?: boolean },
    ): Promise<((key: string) => boolean) | null | "later">;
  };
  /** Can this agent's clearance reach what this resource is labelled (its own label and every folder above it)? Asked once a Vault folder or key an agent made for a person is born (host/src/daemon/daemon.ts). */
  madeFor?: MadeForFacts;
  preview?: { read(token: string, cap: string, input: unknown, trace: string): Promise<{ finish(): unknown }> };
  caps: CapIndex;
  validateInput(cap: string, v: number, input: unknown): string[];
  /** Is this device of this person a terminal signed in with `vyre login`? Absent: no. */
  terminalSignIn?(person: string, device: string): boolean;
  /** The call without what its action does not declare (host/src/daemon/declared-input.ts). The daemon always gives it. `own`: the server calls for itself, so the detail stays and is only told. */
  declared?(cap: CapabilityDef, input: unknown, own: boolean): unknown;
  validateEvent?(name: string, payload: unknown): string[];
  /** kernel authorize bound to the Space's access snapshot */
  authorize(req: AuthReq): KernelDecision;
  /** The folder a person put this chat in, or a chat above it (modules/chat chat_folder_by): the chat's agent may read and save there for them (Req.lent). */
  lentFolder?(threadId: string): { folder: string; person: string } | undefined;
  /** The keys this person named to this agent in this chat (lib/named-keys.ts). */
  namedKeys?(threadId: string, agent: string, person: string): string[];
  /** Is this vault.fill the server opening a connected app's own key for a call that is waiting for it now? */
  opensForApp?(input: unknown): boolean;
  /** Is this principal in the group or role now (lib/seat.ts), from the same snapshot authorize reads. */
  inSeat?(seat: SharedSeat, id: string): boolean;
  /** Was this principal let into this one task by name (gateway/task-named.ts), from the same snapshot. */
  namedOn?(taskId: string, id: string): boolean;
  /** May this person read this chat or channel, by the chat's own rule (daemon/chat-door.ts)? */
  readsChat?(person: string, chat: { type: string; id: string | null }): boolean;
  /** Does nobody of these people open this record with a field missing (daemon/record-access.ts)? Without it no record counts as whole. */
  nothingMissing?(people: readonly string[], record: { type: string; id: string | null }, askers: readonly string[]): boolean;
  /** May this person open this mail message or Inbox conversation, by its mailboxes (seams/mail-closed.ts)? Without it both are closed. */
  mailOpen?(person: string, r: { type: string; id: string | null }): boolean;
  /** May this person see these fields of this record (daemon/record-access.ts)? Without it a read that names fields is closed. */
  opensFields?(person: string, id: string, fields: readonly string[], fieldsOnly?: boolean): boolean;
  /** Was this chat always this person's alone, with agents (daemon/chat-door.ts)? */
  aloneIn?(person: string, threadId: string, from?: string): boolean;
  /** Every active person, from the same snapshot. Throws while it is out of date. */
  everyone?(): readonly string[];
  /** Those of them who may open the company itself: everybody but its guests. */
  members?(): readonly string[];
  /** True when a refused agent is one this caller may not even know of (the person behind the call cannot view it): the refusal reads as not found */
  hidden?(resource: { type: string; id: string | null }, principal: string, actingFor: string | undefined): boolean;
  /** The agent this thing is kept under (its folder, a file in it), if there is one. */
  keptUnder?(id: string): string | undefined;
  /** Is this agent its person's alone (an Assistant, an outside agent)? Told to the chat module only, never to a caller. */
  privateAgent?(agentId: string): boolean;
  /** The input shapes that many actions share (registry $defs): without them the ids in 440 actions are not found. */
  shapes?: Defs;
  /** Is this chat, run or agent there, and may the caller know of it? One that is closed to them goes on as one that is not there (gateway/unseen-ids.ts). `stops` is a call that only stops the work, `seats` one that only changes who is in a chat. */
  sight?(named: Named, who: { principal: CtxSeed["principal"]; actingFor?: string | undefined }, stops: boolean, seats: boolean): Promise<Sight>;
  /** True when a run belongs to a chat that keeps this caller out: only the chat knows, so the host asks it. Whoever may not see the chat reads the answer for a run that does not exist. */
  chatShut?(runId: string, who: { principal: CtxSeed["principal"]; actingFor?: string | undefined }): Promise<boolean>;
  /** Is this person (or the person an agent acts for) a member or guest of the Space: any role or any grant. Needed by capabilities at level 'member' (ruling 69); without it they fall back to view on the Space. */
  membership?(principal: string, actingFor?: string): boolean;
  handler(cap: string, v: number): Handler | undefined;
  /** the module own check that a call could be done by this principal, for the calls that have one (askable.ts) */
  askCheck?(cap: string): Handler | undefined;
  commit(batch: CommitBatch): Promise<EventEnvelope[]>;
  /** What to tell an agent about the files these changes named in a record and that stay closed (daemon/record-file-lock.ts). */
  stayedClosed?(eventIds: readonly string[]): Promise<string | undefined>;
  /** deny and hold audit rows (an allow row rides in the commit) */
  audit?(row: AuditRow): void | Promise<void>;
  /**
   * K5: written and durable before an effect that leaves the Space begins, so the ledger always knows it was begun. The row is an allow row with reason "begun"; the call's ordinary
   * entry follows when it finishes. If this throws, the call does not run: no entry, no effect.
   */
  begin?(row: AuditRow): void | Promise<void>;
  /**
   * ctx.http for a capability not declared outward is reads only (GET and HEAD, no body). "enforce" (the default) refuses anything else; "record" lets it through and tells `onHttpWrite`, so the
   * capabilities that still write through ctx.http are counted and each made outward before the host enforces.
   */
  httpWrites?: "enforce" | "record" | ((cap: CapabilityDef) => "enforce" | "record");
  onHttpWrite?(a: { cap: string; what: string }): void;
  publish?(events: EventEnvelope[]): void;
  idem?: {
    /** `keep`: what of the result is stored for a repeat; omitted, all of it. */
    once<T>(
      principal: string,
      cap: string,
      key: string | undefined | null,
      input: unknown,
      run: (began: () => void) => Promise<T>,
      keep?: (result: T) => unknown,
      opts?: { dedupesByKey?: boolean },
    ): Promise<T>;
    /** Write the approved result over the hold stored for the same key, so the Run's next call of that key gets what was released. */
    settle?(principal: string, cap: string, key: string, input: unknown, result: unknown): Promise<void> | void;
  };
  rate?: RateLimiter;
  gate?: GateHook;
  /**
   * The Personal Space gate (P-H_19, spec 2.1): asked first for every capability. In a Personal Space it throws `permission.needs_team` for a team-only capability, before validation,
   * authorize or any handler work. The sync module's `createPersonalHost(...)` satisfies this; a Team Space passes nothing, or a gate that never throws.
   */
  personal?: { gate(cap: string, traceId: string, call?: PersonalCall): void };
  /**
   * The licence: asked once, at the start, beside the Personal gate, before validation. It throws a HostError itself when the call may not start, and returns nothing when it may. Absent: no rule, as before.
   * What it is given is what it needs to tell a read from a change, a person from an agent, and finishing something from starting it. For the last it gets the input, which is not checked yet.
   */
  license?: { gate(call: { cap: string; effects: CapabilityDef["effects"]; caller: string; callerId: string; step: boolean; inside?: string; input?: unknown }, traceId: string): void };
  /**
   * Called with the resource a call resolved to, before it is authorized: a resource that exists only on demand (a connector that ships with the server) is registered here, so the
   * decision finds it. Nothing to do for any other resource.
   */
  ensureResource?(resource: ResourceRef): Promise<void>;
  /**
   * Called before an agent's call is authorized: an agent born before its person's access was in the snapshot (a new Assistant is made the moment its person's account exists) is brought up to what its
   * person may do now, so its very first call is judged on that and not on the birth (F76). Nothing to do for a person or for an agent that is already whole.
   */
  agentReady?(agentId: string): Promise<void>;
  /** vault name or handle to item id, for `resolve` bindings; `person`: whose items come first (their own, then the ones they may see), so a hidden item never shadows a visible one */
  resolveItem?(type: string, kind: "name" | "handle", value: string, person?: string): string | null;
  /** Is this Vault item hidden from this person (another person's Mine item, or one they may not use)? A name or handle that resolves to one reads as one that does not exist. */
  /** An agent's own report on its own task in an outside-started Automation Run's thread (submit, ask, block, its notes, a post there): Ask first does not park it. */
  ownTaskReport?(c: CapabilityDef, input: unknown, seed: CtxSeed): Promise<boolean>;
  /** Why a Vault item is not this person's to see: "mine" (another person's Mine item, hidden always), "other" (the person alone may not use it), or false. */
  vaultHidden?(itemId: string, person: string): "mine" | "other" | false;
  /** spend so far per meter, for the spend policies */
  spend?(principal: string): Record<string, number> | undefined;
  /** module services for the handler context: db, vault, http, schedule, seal */
  services?(
    seed: CtxSeed,
    cap: CapabilityDef,
  ): Partial<Pick<Ctx, "db" | "vault" | "http" | "schedule" | "seal" | "blobs" | "keys" | "readAs" | "wordsAlong" | "moveLook">>;
  /** P-H_16: registers the objects a call brought into being as resources, in the same commit (host/src/gateway/resources.ts) */
  resources?: ResourceRegistrar;
  /** an agent made by a call becomes an access principal in the same commit (host/src/gateway/principals.ts) */
  principals?: PrincipalRegistrar;
  log?: Logger;
  onSpan?(s: SpanRecord): void;
  now?(): number;
  randomHex?(bytes: number): string;
}

export type InvokeResult =
  /** `notice`: something the caller should know about what it did, beside the answer */
  | { status: "ok"; output: unknown; traceId: string; notice?: string | undefined }
  | { status: "held"; taskId: string; runId?: string | undefined; traceId: string };

const defaultHex = (n: number): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const DESTRUCTIVE = /(^|[._])(delete|remove|purge|erase|destroy)([._]|$)/;
/** Reasons that stop an ask: the asking agent itself is not live here, or a policy on the caller refuses it. */
const ASK_STOPS: ReadonlySet<string> = new Set([
  "not_a_member",
  "suspended",
  "agent_needs_actor",
  "provider_label",
  "limit",
]);
const SCOPED_RECORD_READS = new Set([
  "records.get",
  "records.get_many",
  "records.as_of",
  "records.query",
  "records.search",
  "records.history",
  "records.activity",
  "records.view",
  "records.update_many",
  "records.update",
  "records.restore_version",
  "records.relate",
  "records.values.review",
  "records.merge",
  "records.restore",
]);
const noop = (): void => {};
const nullLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop };


/** What the Personal gate may read of a call: its raw input (before validation) and who makes it. */
export interface PersonalCall {
  input: unknown;
  principal: PrincipalSeed;
  actingFor?: string | undefined;
}

/**
 * The share capabilities a Personal Space still serves for the person's own agents and automations. In a Personal Space everything belongs to the one person, and their agents and automations
 * act for them, so giving one of them Use on their own item is not sharing with anyone else. A person, group, role, link or outside actor still needs a Team Space.
 */
export const OWN_SHARE_CAPS: ReadonlySet<string> = new Set([
  "vault.share",
  "vault.unshare",
  "access.share",
  "access.unshare",
]);
const OWN_SUBJECT_KINDS: ReadonlySet<string> = new Set(["agent", "service"]);

/** The plain line a person sees for a refused team-only call: never the capability's name. */
export function needsTeamLine(cap: string): string {
  return OWN_SHARE_CAPS.has(cap)
    ? "Sharing with other people needs a Team Space. Create or join one to share this."
    : "Needs a Team Space. Create or join one to use this.";
}

/**
 * A person closing something of their own: one record to "Only me", or a Files folder following a record that is ALREADY "Only me". Neither can open anything to anybody, so both hold in a
 * Personal Space too, and what they close stays closed. A folder tied to an open record would open whatever held it shut, so that is sharing again, as is any other word in the call.
 */
function closes(input: unknown, onlyMe: (recordId: string) => boolean): boolean {
  if (input === null || typeof input !== "object") return false;
  const { resource, audience, follows, idempotencyKey, ...rest } = input as Record<string, unknown>;
  const type = (resource as { type?: unknown } | null | undefined)?.type;
  if (Object.keys(rest).length > 0) return false;
  return (type === "record" && audience === "me" && follows === undefined) || (type === "folder" && typeof follows === "string" && audience === undefined && onlyMe(follows));
}

/** The subject of a share call, read defensively (the gate runs before validation). */
function shareSubject(input: unknown): { kind: string; id: string } | null {
  const s = input !== null && typeof input === "object" ? (input as { subject?: unknown }).subject : undefined;
  if (s === null || typeof s !== "object") return null;
  const { kind, id } = s as { kind?: unknown; id?: unknown };
  return typeof kind === "string" && typeof id === "string" && id !== "" ? { kind, id } : null;
}

/**
 * The Personal Space matrix as an invoke gate (spec 2.1): in a Personal Space a capability whose manifest says `teamOnly` is refused with `permission.needs_team`. Same rule and wording as
 * the sync module's createPersonalHost(...).gate (host never imports a module, so the daemon builds this one from the registry's rows and the Space kind). One exception: a share capability
 * (OWN_SHARE_CAPS) a person makes to an agent or automation that `owns` says is theirs. Without `owns` there is no exception. The other: a person closing something of their own (closes).
 */
export function personalMatrix(o: {
  kind: () => "personal" | "team";
  caps: Iterable<{ name: string; teamOnly?: boolean }>;
  /** Whether this agent (kind "agent") or automation (kind "service", svc_<id>) belongs to this person. */
  owns?: (subject: { kind: string; id: string }, person: string) => boolean;
  /** Whether this record is open to its one person only. Without it no folder is let through. */
  onlyMe?: (recordId: string) => boolean;
}): NonNullable<InvokeDeps["personal"]> {
  const teamOnly = new Set<string>();
  for (const c of o.caps) if (c.teamOnly === true) teamOnly.add(c.name);
  const own = (cap: string, call: PersonalCall | undefined): boolean => {
    if (!o.owns || !call || !OWN_SHARE_CAPS.has(cap) || call.principal.kind !== "person") return false;
    const subject = shareSubject(call.input);
    return subject !== null && OWN_SUBJECT_KINDS.has(subject.kind) && o.owns(subject, call.principal.id);
  };
  return {
    gate(cap, traceId, call) {
      if (o.kind() !== "personal" || !teamOnly.has(cap) || own(cap, call)) return;
      if (cap === "access.audience_set" && call?.principal.kind === "person" && !call.actingFor && closes(call.input, o.onlyMe ?? (() => false))) return;
      throw fail("permission.needs_team", traceId, {
        message: needsTeamLine(cap),
        details: { capability: cap },
        next: [{ kind: "open_settings", label: "Create or join a Team Space" }],
      });
    },
  };
}

/** What an unexpected error says, with every known secret and every key-shaped value (lib/hooks.ts redact) taken out. It never throws: a value that cannot be read says so. */
export function unexpectedWords(
  e: unknown,
  secrets: readonly string[],
  o: { withhold?: boolean } = {},
): { message: string; stack: string; head: string } {
  try {
    const clean = (t: string): string => {
      let out = t;
      for (const x of secrets) if (x.length >= 6) out = out.split(x).join("[hidden]");
      return redact(out, 100_000);
    };
    const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    const lines = (e instanceof Error && typeof e.stack === "string" ? e.stack : message).split("\n");
    const frames = lines.filter((l) => /^\s+at /.test(l));
    // a call that used a Vault value: what the error says may quote it, so only its class and the frames (file and line) are kept
    if (o.withhold) {
      const said = `${e instanceof Error ? e.name : "Error"}: (message withheld: this call used a Vault value)`;
      return {
        message: said,
        stack: clean(frames.slice(0, 8).join("\n")),
        head: [said, ...frames.slice(0, 4)].map(clean).join("\n"),
      };
    }
    // `stack`: the frames (eight); `head`: what the logs.db row keeps, the same scrubbed text cut to five lines
    return {
      message: clean(message).slice(0, 1000),
      stack: clean(frames.slice(0, 8).join("\n")),
      head: clean(lines.slice(0, 5).join("\n")),
    };
  } catch {
    return { message: "an error that could not be read", stack: "", head: "" };
  }
}

// at most one full line a minute for the same capability and message, then one line with the count: a poll or a retry loop into a broken capability cannot fill the log
const written = new Map<string, { at: number; hidden: number }>();
const REPEAT_MS = 60_000;
function writeUnexpected(
  a: { cap: string; traceId: string; message: string; stack: string },
  at: number = Date.now(),
): void {
  try {
    const key = `${a.cap}|${a.message.split("\n")[0]}`;
    const was = written.get(key);
    if (was && at - was.at < REPEAT_MS) {
      was.hidden++;
      return;
    }
    if (written.size > 500) written.clear();
    written.set(key, { at, hidden: 0 });
    process.stderr.write(
      `vyred: handler threw ${JSON.stringify({ ...a, ...(was && was.hidden > 0 ? { repeated: was.hidden } : {}) })}\n`,
    );
  } catch {
    /* logging never throws into a call */
  }
}
/** When all that is wrong is that there is too much of something, a person can do something about it, so it is said. Anything else keeps the general line: the reason is in `details`. */
function tooMuch(problems: readonly string[]): { message?: string } {
  const all = (rule: string): boolean => problems.every((p) => p.endsWith(`: ${rule}`));
  if (all("too long")) return { message: "That text is too long. Make it shorter and try again." };
  if (all("too many items")) return { message: "That is too many at once. Do it in smaller parts." };
  return {};
}
/** The rules the generated validators (generated/validators/core.ts) put after a path. A text that is not one of them is not kept: it could carry what the caller wrote. */
const INPUT_RULE =
  /^(?:required|not the constant|not in enum|too short|too long|pattern|below minimum|above maximum|too few items|too many items|matches none of anyOf|expected (?:string|number|integer|boolean|array|object|null)(?:\|(?:string|number|integer|boolean|array|object|null))* got (?:string|number|integer|boolean|array|object|null))$/;
type SchemaNode = {
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  additionalProperties?: SchemaNode | boolean;
  oneOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  allOf?: SchemaNode[];
};
/** The schema node a path segment leads to, or null when the schema does not name it (a key the caller chose). */
function stepInto(n: SchemaNode, seg: string): SchemaNode | null {
  if (/^\d+$/.test(seg)) return n.items ?? {};
  if (n.properties && Object.hasOwn(n.properties, seg)) return n.properties[seg] ?? {};
  for (const alt of [...(n.oneOf ?? []), ...(n.anyOf ?? []), ...(n.allOf ?? [])]) {
    const hit = stepInto(alt, seg);
    if (hit) return hit;
  }
  return null;
}
/**
 * The inputs a refused call got wrong, as the log row keeps them: a path and the rule it broke, from the validators' own list ("/title: required"). Never a value: a rule that is not one of the validators' words is
 * left out, and with the capability's input schema a path segment the schema does not name (a key the caller chose) is written as "*". At most twenty are kept.
 */
export function rejectedFields(problems: readonly string[], schema?: unknown): Array<{ path: string; rule: string }> {
  const out: Array<{ path: string; rule: string }> = [];
  for (const p of problems) {
    const i = p.indexOf(": ");
    const path = i < 0 ? p : p.slice(0, i);
    const rule = i < 0 ? "invalid" : p.slice(i + 2);
    if (!/^(?:\/[A-Za-z0-9_$-]{1,60}){1,8}$/.test(path) || !INPUT_RULE.test(rule)) continue;
    let shown = path;
    if (schema !== undefined) {
      let node: SchemaNode | null = schema as SchemaNode;
      const parts: string[] = [];
      for (const seg of path.slice(1).split("/")) {
        const next: SchemaNode | null = node === null ? null : stepInto(node, seg);
        parts.push(next === null && !/^\d+$/.test(seg) ? "*" : seg);
        node =
          next === null ? (typeof node?.additionalProperties === "object" ? node.additionalProperties : null) : next;
        if (node === null) node = {};
      }
      shown = `/${parts.join("/")}`;
    }
    out.push({ path: shown, rule });
    if (out.length === 20) break;
  }
  return out;
}
/** Does this call name a Vault value (a #Handle.field reference) or belong to the Vault: its errors are logged without their words. */
export const usesVault = (cap: string, input: unknown): boolean => {
  if (cap.startsWith("vault.")) return true;
  try {
    return /#[A-Za-z0-9_]+\.[A-Za-z0-9_]+/.test(JSON.stringify(input) ?? "");
  } catch {
    return false;
  }
};
/** Tests: forget what was written. */
export const resetUnexpectedLog = (): void => written.clear();

/**
 * Commit events a call made (or should have made) outside the call itself: after a stop between a record's own write and the call's commit (host/src/daemon/record-announce.ts). The events are stamped with `seed` as the
 * call would have stamped them, the objects they bring into being become resources and grants as in the call, and they are committed and published. No audit row: the call is not made again.
 */
export type CommitEvents = (
  cap: string,
  input: unknown,
  seed: CtxSeed,
  events: { name: EventName; subject: string; payload: unknown; id?: string; opts?: EmitOpts }[],
  /** the depth of the call being made good (an Automation chain's count carries on from it) */
  opts?: { depth?: number },
) => Promise<EventEnvelope[]>;
export type Invoke = ((cap: string, input: unknown, seed: CtxSeed) => Promise<InvokeResult>) & {
  commitEvents?: CommitEvents;
  /**
   * Would this read be allowed, asked now: steps 1 and 5 only (resolve the resource, authorize). Nothing runs, nothing is written: no handler, no audit row, no rate limit, no
   * event. Yes only for a read the kernel allows outright; anything else (a write, a Gate obligation, a Vault item, a resource that cannot be resolved, any throw) is no.
   */
  decide?: Decide;
};
export type Decide = (cap: string, input: unknown, seed: CtxSeed) => Promise<boolean>;

/** What the server knows that decides whether an agent needs a grant on a thing it just made (host/src/daemon/daemon.ts, from the access snapshot). */
export interface MadeForFacts {
  /** Does the agent's clearance reach the label of this place (its own and every folder above it)? */
  clears(agentId: string, resourceId: string): boolean;
  /** Is this place inside a person's Mine (a private root)? */
  inMine(resourceId: string): boolean;
}

/**
 * The one rule for what an agent holds on a thing it just made for the person it acts for (owner ruling, 14 Nov 2026: what an agent makes for me is mine, and that agent can use it at once). Written in the
 * same commit as the birth (invoke adds the grant to the events of the call that made the thing), so there is no moment when the person owns it and the agent that made it is refused, and no grant for a
 * thing that was never made. Only the agent that made it, only at its birth, never at a later move, never to another agent. The grant is the person's (`by`), can be removed by them like any grant, and adds no
 * power beyond the person: every call the agent makes still takes the lower of its grants and its asker's access.
 *   record type  Manage, no source (it sets who the type is open to as part of the same work). Until this change the old record-type block granted without the owner and clearance checks; the registrar
 *                makes the person the owner of what an agent makes for them, so the owner check changes nothing in practice, and a record type in a place above the agent's clearance now gets no grant
 *   site         Edit, only the site this call created
 *   vault folder Edit, vault key Use; both carry the source made-by:<agent> so the share list shows who made it
 * Skipped, not failed (the call still succeeds, the thing is the person's), when: the place is labelled above the agent's clearance (`facts.clears`); the thing is inside a person's Mine (the agent reaches it only
 * while acting for its owner, so a key there needs no grant; the Mine folder itself gets Edit so the agent can put the key in). The grant is removed again if the thing changes owner or moves above the agent's clearance (modules/access/consumers.ts). The agent gets no
 * grant, so its next call on it is refused above clearance in the usual words.
 */
export function madeForGrant(
  row: { id: string; type: string; parent_id?: string | null | undefined; owner_id?: string | null | undefined },
  events: readonly { type: string; payload?: unknown }[],
  seed: { principal: { kind: string; id: string }; actingFor?: string | undefined },
  facts?: MadeForFacts,
): { level: "manage" | "edit" | "use"; source: boolean } | null {
  if (seed.principal.kind !== "agent" || !seed.actingFor?.startsWith("usr_")) return null;
  // one order of checks for every kind: what it is and at what level, whose it is, whether the place is within the agent's clearance, then the kind's own skips
  let level: "manage" | "edit" | "use";
  if (row.type === "record_type") level = "manage";
  else if (row.type === "site") {
    const born = events.some(
      (e) => e.type === "site.created" && (e.payload as { siteId?: unknown } | undefined)?.siteId === row.id,
    );
    if (!born) return null;
    level = "edit";
  } else if (row.type === "vault_folder") level = "edit";
  else if (row.type === "vault_item") level = "use";
  else return null;
  if (row.owner_id !== seed.actingFor) return null;
  if (facts && !facts.clears(seed.principal.id, row.parent_id ?? row.id)) return null;
  if (level === "manage") return { level, source: false };
  // a thing inside a person's Mine gets nothing: the agent reaches it while acting for the owner (Use), which is all a key needs. The Mine FOLDER itself (a private root, no parent) does get Edit: the gateway
  // asks Edit on a folder before the agent may put a key in it, and the kernel gives an agent acting for the owner only Use there. The grant is the person's, and it holds only while the agent acts for them: for
  // anyone else the call takes the lower of the agent's grants and that person's access, which in someone's Mine is none.
  if (facts && row.parent_id != null && facts.inMine(row.parent_id)) return null;
  return { level, source: true };
}

/** What lets another device in as the person. */
const LETS_IN: ReadonlySet<string> = new Set(["identity.pair_create", "identity.scan_start", "identity.scan_approve", "identity.scan_cancel"]);
// Changing the server's version or channel: a yes on a card would update the whole company's server, so an agent or an app from outside is refused and nobody is asked.
const UPDATE_CHANGES: ReadonlySet<string> = new Set(["updates.channel_set", "updates.apply", "updates.rollback"]);
const SERVER_ONLY: ReadonlySet<string> = new Set(["gate.grants.take", "gate.grants.goal", "gate.judge", "gate.check", "mcp.session.mint", "devices.register", "devices.epoch_bump"]);

/** The capabilities of the connectors module that call a connected app with the key it was set up with. */
const APP_CALLS = /^(connectors|connections|sync_types)\./;
export function createInvoke(deps: InvokeDeps): Invoke {
  // a yes to carried words covers one action to one place, for what had been read when the person was asked. Each open question keeps its own reads, found again by the words it asks about
  const question = (at: string, input: unknown): string =>
    `${at}\n${sha256Hex(JSON.stringify(input, (k, v: unknown) => (k === "idempotencyKey" ? undefined : v)) ?? "")}`;
  // kept in the database (gateway/carried-yes.ts), both the open questions and the yeses; only a test without one keeps them in memory
  const yeses: CarriedYeses = deps.carriedYeses ?? new Map<string, readonly string[]>();
  const now = deps.now ?? Date.now;
  const hex = deps.randomHex ?? defaultHex;
  const log = deps.log ?? nullLogger;
  /** events a handler marked afterFailure (EmitOpts): written even when the call is refused */
  const survivors = new WeakSet<EventEnvelope>();
  let lastHlc: Hlc | null = null;
  const nextHlc = (): string => {
    lastHlc = tickHlc("server", now(), lastHlc);
    return formatHlc(lastHlc);
  };

  const handInEnded = async (cap: string, input: unknown, seed: CtxSeed, details: unknown): Promise<void> => {
    const taskId = refusedHandIn(cap, input, seed, details);
    if (taskId !== undefined) await deps.handInRefused?.(taskId, seed);
  };
  /** Whatever a call of an agent answers, a refusal too, may hold words of a goal it opened in this chat (goalsNow). */
  const invoke: Invoke = async (capName, given, seed) => {
    const places = agentIn(seed, seed.approval === undefined ? (seed.depth ?? 0) : 0)?.places ?? [];
    const counted = goalsNow(places);
    try {
      return await answered(capName, given, seed);
    } finally {
      counted();
    }
  };
  const answered: Invoke = async (capName, given, seed) => {
    let input = given;
    const t0 = now();
    const parent = seed.trace;
    const trace: TraceContext = {
      traceId: parent?.traceId ?? hex(16),
      spanId: hex(8),
      ...(parent ? { parent: parent.spanId } : {}),
    };
    const traceId = trace.traceId;
    let cap: CapabilityDef | undefined;
    // how far this call got: not yet asked, on its way through the checks, or handed to its handler
    let reached: "no" | "checks" | "handler" = "no";
    const span = (status: SpanRecord["status"], code?: string): void => {
      deps.onSpan?.({
        traceId,
        spanId: trace.spanId,
        parent: trace.parent,
        name: "invoke",
        cap: capName,
        startedAt: t0,
        ms: now() - t0,
        status,
        code,
        principal: seed.principal.id,
      });
    };
    try {
      // 1 resolve
      cap = deps.caps.get(capName, seed.v);
      if (!cap)
        throw fail("validation.unknown_capability", traceId, {
          message: "There is no such capability.",
          details: { cap: capName, v: seed.v ?? null },
        });
      const c = cap;
      // What the action does not declare is taken off before anything looks at the call, so the checks, the question to a person and the action see the same one. A call a person already said yes to runs as they saw it.
      if (deps.declared && !(seed.approval !== undefined && deps.gate?.verify(seed.approval, { cap: c, input, seed: { ...seed, trace } }) === true)) input = deps.declared(c, input, forItself(seed));
      deps.personal?.gate(c.name, traceId, { input, principal: seed.principal, actingFor: seed.actingFor });
      deps.license?.gate({ cap: c.name, effects: c.effects, input, caller: seed.principal.kind, callerId: seed.principal.id, step: seed.step !== undefined, ...(seed.callerCap !== undefined && (seed.depth ?? 0) > 0 ? { inside: seed.callerCap } : {}) }, traceId);
      // A Personal Space on several computers: a send, post or payment inside a scheduled step happens only on the computer that holds the schedule lease at that moment (host/src/peers/runner.ts).
      // Anywhere else the step parks and the holder carries it on after the next sync, so two computers that both thought they held the lease cannot both send.
      if (seed.step && c.effects === "outward" && deps.scheduledHere && !deps.scheduledHere()) {
        throw fail("internal.unavailable", traceId, {
          message: "Waiting for the computer that runs scheduled work.",
          details: { cap: c.name, reason: NOT_SCHEDULING_COMPUTER },
        });
      }
      const depth = seed.depth ?? 0;
      if (depth >= MAX_DEPTH)
        throw fail("validation.precondition_failed", traceId, {
          message: "Calls nest too deeply.",
          details: { depth, limit: MAX_DEPTH },
        });

      // A terminal sign-in is not the person being there (terminal-refuse.ts). Before the input is looked at, so nothing is told about what it names.
      if (seed.principal.kind === "person" && seed.device && terminalRefuses(c.name, c.effects, depth) && deps.terminalSignIn?.(seed.principal.id, seed.device))
        throw fail("permission.role_lacks_permission", traceId, {
          message: "A terminal can not do this. Do it in the Vyre app.",
          details: { cap: c.name, reason: "terminal" },
        });
      // and what it sends is never the person's own order: nothing that asks for words they typed in the app takes these
      if (depth === 0 && seed.principal.kind === "person" && seed.device && deps.terminalSignIn?.(seed.principal.id, seed.device)) seed = { ...seed, origin: "terminal" };

      // 2 validate
      const problems = deps.validateInput(c.name, c.v, given);
      if (problems.length)
        throw fail("validation.bad_input", traceId, { ...tooMuch(problems), details: { errors: problems.slice(0, 20), cap: c.name } });

      // A preview never enters idempotency, Gate, module handlers or ctx.call.
      // The closed read facade returns a final synchronous authority/redaction
      // check, run after the awaited audit commit and immediately before release.
      if (seed.previewToken) {
        if (!deps.preview || seed.preAuth || depth !== 0 || c.effects !== "read")
          throw fail("permission.no_grant", traceId);
        const result = await deps.preview.read(seed.previewToken, c.name, input, traceId);
        await deps.commit({
          cap: c.name,
          v: c.v,
          principal: seed.principal.id,
          events: [],
          audit: {
            class: "allow",
            cap: c.name,
            v: c.v,
            principal: seed.principal.id,
            actingFor: seed.actingFor,
            decisionId: `dec_${hex(16)}`,
            reason: "ok",
            resource: null,
            traceId,
            spanId: trace.spanId,
            at: now(),
            risk: c.risk,
          },
        });
        return { status: "ok", output: await result.finish(), traceId };
      }

      const paged = await openRows(c, input, seed, depth, trace, t0);
      if (paged !== undefined) return { status: "ok", output: paged, traceId };

      let collectionRateChecked = false;
      if (
        !(seed.preAuth && isHostService(seed.principal)) &&
        deps.recordAccess?.collection &&
        ["records.query", "records.search", "records.counts"].includes(c.name)
      ) {
        const resource = resolveResource(c, input, seed.space, deps.resolveItem, seed.principal);
        const req: AuthReq = {
          principal: seed.principal.id,
          actingFor: seed.actingFor,
          provider: seed.provider,
          action: { perm: c.permission, level: "view" },
          resource,
          now: now(),
          cap: c.name,
          input,
        };
        if (c.rate && deps.rate) {
          const key = c.rate.scope === "space" ? `space:${seed.space}:${c.name}` : `${seed.principal.id}:${c.name}`;
          if (!deps.rate.take(key, c.rate, now()))
            throw fail("rate_limit.exceeded", traceId, { details: { cap: c.name, perSeconds: c.rate.perSeconds } });
          collectionRateChecked = true;
        }
        const scoped = await deps.recordAccess.collection(c.name, input, seed, req, traceId);
        if (scoped) {
          await deps.commit({
            cap: c.name,
            v: c.v,
            principal: seed.principal.id,
            events: [],
            audit: {
              class: "allow",
              cap: c.name,
              v: c.v,
              principal: seed.principal.id,
              actingFor: seed.actingFor,
              decisionId: `dec_${hex(16)}`,
              reason: "ok",
              resource,
              traceId,
              spanId: trace.spanId,
              at: now(),
              risk: c.risk,
            },
          });
          const found = await handBack(c, input, await scoped.finish(), seed, traceId, { top: depth === 0, opened: openedBy(seed, depth, false), startedAt: t0 });
          const give = noterOf(c, seed, depth, resource, traceId, input);
          const rows = give ? await give(found) : found;
          return { status: "ok", output: rows, traceId };
        }
      }

      // 3 idempotency: a 'key' capability requires the key; the stored result of a repeat is returned without running anything.
      // An approval runs under key:approved, so it is not a replay of the hold, then that result replaces the hold. The Run calls the same key again and gets what was released.
      let key: string | undefined;
      let rawKey: string | undefined;
      if (c.idempotency === "key") {
        const k = (input as { idempotencyKey?: unknown } | null)?.idempotencyKey;
        if (typeof k !== "string" || k.length === 0)
          throw fail("validation.bad_input", traceId, {
            details: { errors: ["/idempotencyKey: required"], cap: c.name },
          });
        rawKey = k;
        key = seed.approval ? `${k}:approved` : k;
      }
      // what an agent from outside may not write by itself, because of what it read, its person is asked about; nothing was changed yet, for a refusal from a call inside it never gets here (refusedInside)
      let ran = false;
      const steps = (keep?: () => void): Promise<InvokeResult> => {
        ran = true;
        reached = "checks";
        const began = (): void => {
          reached = "handler";
          keep?.();
        };
        return stepsFour(c, input, seed, trace, depth, collectionRateChecked, began).catch((e: unknown) => {
          const { details } = toVyreError(e instanceof NoEffect ? e.inner : e, traceId).error;
          if (depth === 0 && mayBeAsked(c.name) && asksAboutWords(c.name, seed, details)) return stepsFour(c, input, askAboutWords(seed), trace, depth, true, began);
          return handInEnded(c.name, input, seed, details).then(() => { throw e; });
        });
      };
      // whatever gives a person a place takes its turn from the check to the commit, so two at once cannot share the last one
      const run = (began?: () => void): Promise<InvokeResult> => (givesPlaces(c.name, input) ? placesTurn(seed.space, () => steps(began)) : steps(began));
      // the answer kept for a repeat never holds a person's own memory in words (owner ruling 3 Nov 2026: it is sealed under their key, and events.db is not)
      const result =
        key !== undefined && deps.idem
          ? await deps.idem.once(
              seed.principal.id,
              c.name,
              key,
              // what a person typed is never kept, not even as a hash of it: the batch is told apart by its key and number (terminal.keys' own ledger), so the stored input leaves the keys out
              c.name === "terminal.keys" ? withoutTypedKeys(input) : input,
              run,
              (kept: unknown) => withoutDownloadLinks(
                c.name.startsWith("memory.")
                  ? withoutPersonalWords(kept)
                  : c.name === "terminal.keys"
                    ? withoutScreen(kept)
                    : c.name === "talk.speak" || c.name === "talk.read_aloud"
                      ? withoutAudio(kept)
                      : kept,
              ),
              { dedupesByKey: (c as { dedupesByKey?: boolean }).dedupesByKey === true },
            )
          : await run();
      if (!ran && result.status === "held" && seed.principal.kind === "agent") stillAsked(deps.gate?.answered?.(result.taskId), result.taskId, c.name, traceId);
      if (seed.approval && rawKey && result.status === "ok")
        await deps.idem?.settle?.(seed.principal.id, c.name, rawKey, input, withoutDownloadLinks(result));
      span(result.status === "held" ? "held" : "ok");
      // a retry that worked after a refusal for input: one row, so the first-call record can say the second attempt succeeded
      if (seed.callMeta?.afterReject === true && depth === 0)
        log.info("invoke.retry_ok", { cap: capName, traceId, status: "ok", tool: seed.callMeta.tool, first: false });
      if (depth === 0) forgetCallSecrets(traceId);
      return { ...result, traceId };
    } catch (e) {
      // a handler that was certain nothing left said so with NoEffect (the key was freed); the caller sees the error it meant to raise
      const nothing = e instanceof NoEffect || isMarkedNoEffect(e) || (reached as string) === "checks";
      if (e instanceof NoEffect) e = e.inner;
      if ((e as { code?: unknown } | null)?.code === "idem_conflict")
        e = fail("validation.precondition_failed", traceId, {
          message: "That key was already used with different input.",
          details: { reason: "idempotency_conflict", cap: capName },
        });
      // K8: the same key began this call before and it never finished, so it may have taken effect; the person or the agent checks before asking again
      if ((e as { code?: unknown } | null)?.code === "may_have_run")
        e = fail("validation.precondition_failed", traceId, {
          message: "This may already have gone through. Check on the other side first, or ask a person, before it is sent again.",
          details: { reason: "may_have_taken_effect", cap: capName },
        });
      const { error, unexpected } = toVyreError(e, traceId);
      // the span first: the log can then tell a repeat of the same failure, which it counts, from a new one
      span(error.code.startsWith("permission.") ? "denied" : "error", error.code);
      if (unexpected) {
        // the caller only ever sees "Something went wrong on our side"; the server keeps what really happened, always (the logs.db row can be counted away as a repeat or trimmed, so it is also written to the server's own output)
        const said = unexpectedWords(e, [...(deps.secrets?.() ?? []), ...callSecretsOf(traceId)], {
          withhold: usesVault(capName, input),
        });
        // the row keeps the scrubbed head of the stack (five lines): the sink drops a message key as content, and the stack text is scrubbed the same way as the line
        log.error("handler threw", { cap: capName, traceId, stack: said.head });
        try {
          (deps.onUnexpected ?? writeUnexpected)({ cap: capName, traceId, message: said.message, stack: said.stack });
        } catch {
          /* never throws into the call */
        }
      }
      // who was refused: without the caller and the person it acted for, a refusal in the log cannot be traced to a session
      log.info("invoke", {
        cap: capName,
        traceId,
        status: error.code,
        actor: seed.principal.id,
        ...(seed.actingFor ? { onBehalf: seed.actingFor } : {}),
        // which inputs a refused call got wrong (names and rules, never values), and which tool made it
        ...(error.code === "validation.bad_input"
          ? {
              fields: rejectedFields(
                ((error.details as { errors?: unknown } | undefined)?.errors as string[] | undefined) ?? [],
                cap?.input,
              ),
            }
          : {}),
        ...(seed.callMeta ? { tool: seed.callMeta.tool, first: seed.callMeta.first } : {}),
        ...(seed.thread ? { threadId: seed.thread } : {}),
        ...(seed.run ? { runId: seed.run } : {}),
      });
      if ((seed.depth ?? 0) === 0) forgetCallSecrets(traceId);
      throw nothing ? sayNothingLeft(new HostError(error)) : new HostError(error);
    }
  };

  /** What a person or an agent asks for at the door, or a step of an automation in their name. What Vyre itself does, and a call a person already said yes to, is not asked about. */
  async function unseenIn(c: CapabilityDef, input: unknown, seed: CtxSeed, depth: number): Promise<Unseen | null> {
    const ask = deps.sight;
    // an agent hears that an app is not there before the Gate asks its person about it
    const itself = ANSWERS_ITSELF.has(c.name) && seed.principal.kind !== "agent";
    if (!ask || itself || seed.preAuth || seed.origin === "hook" || seed.approval !== undefined) return null;
    if (seed.principal.kind === "service" || (depth !== 0 && seed.step === undefined)) return null;
    // the Gate asks its own module in the Space owner's name (daemon/gate-hook.ts), about the chat an agent works in: that chat may well be closed to the owner, who is told nothing here
    if (seed.origin === "gate" && c.name.startsWith("gate.")) return null;
    const stops = c.name === "runs.node.control" && (input as { action?: unknown } | null)?.action === "stop";
    const seats = c.name === "channels.members.add" || c.name === "threads.members.add" || c.name === "threads.members.remove";
    const look = async (named: Named): Promise<Sight> => {
      // a chat only just made, or one from before chats were filed under their channel, is filed first: else a guest who may open it reads that it is not there
      if (named.type === "thread") await deps.ensureResource?.({ type: "thread", id: named.id });
      // asking for access answers the same for anything (modules/access/handlers/request.ts), and the thing keeps its id so that its owner is asked
      return c.name === "access.request" ? "open" : ask(named, seed, stops, seats);
    };
    return hideUnseen(c.input, input, look, deps.shapes);
  }

  // 4 rate limit, 5 authorize and Gate, 6 handler, 7 commit, 8 publish
  async function stepsFour(
    c: CapabilityDef,
    input: unknown,
    asked: CtxSeed,
    trace: TraceContext,
    depth: number,
    rateChecked = false,
    began?: () => void,
    hid?: Unseen,
  ): Promise<InvokeResult> {
    const traceId = trace.traceId,
      t = now();
    // the closed reads a yes covers for this call
    let covered: readonly string[] = [];
    // a chat or run that keeps this caller out is, from here on, one that does not exist; they read the id they gave
    const given = hid?.back;
    const unseen = hid === undefined ? await unseenIn(c, input, asked, depth) : null;
    if (unseen !== null)
      return stepsFour(c, unseen.input, asked, trace, depth, rateChecked, began, unseen).then(unseen.back, (e: unknown) => {
        const { error, unexpected } = toVyreError(e instanceof NoEffect ? e.inner : e, traceId);
        if (unexpected) throw e;
        const said = new HostError(unseen.back(error));
        if (e instanceof NoEffect) throw new NoEffect(said);
        throw isMarkedNoEffect(e) ? noEffect(said) : said; // the new error keeps the promise of the first
      });
    // the turn read the chat's mode when it started; the Gate goes by the mode now
    const readMode =
      asked.chatMode !== undefined && asked.thread !== undefined
        ? deps.gate?.mode?.(asked.thread, asked.actingFor)
        : undefined;
    // Never ask counts only when it is read now, for an agent working in a chat for a person; anywhere else it is Auto
    const neverStands =
      readMode === "never" &&
      asked.principal.kind === "agent" &&
      asked.actingFor?.startsWith("usr_") === true &&
      asked.step === undefined;
    const saidMode = readMode ?? asked.chatMode;
    const liveMode = saidMode === "never" && !neverStands ? "auto" : saidMode;
    let seed: CtxSeed = liveMode === asked.chatMode ? asked : { ...asked, chatMode: liveMode };
    if (c.rate && deps.rate && !rateChecked) {
      const k = c.rate.scope === "space" ? `space:${seed.space}:${c.name}` : `${seed.principal.id}:${c.name}`;
      if (!deps.rate.take(k, c.rate, t))
        throw fail("rate_limit.exceeded", traceId, { details: { cap: c.name, perSeconds: c.rate.perSeconds } });
    }
    // a second limit on one value of the input (the token a caller presents), so one value cannot be tried over and over from many sources
    if (c.rateByInput && deps.rate && !rateChecked) {
      let at: unknown = input;
      for (const part of c.rateByInput.pointer.split("/").slice(1)) at = at !== null && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined;
      if (typeof at === "string" && !deps.rate.take(`input:${c.name}:${at}`, c.rateByInput, t))
        throw fail("rate_limit.exceeded", traceId, { details: { cap: c.name, perSeconds: c.rateByInput.perSeconds } });
    }

    let resource: ResourceRef | null = null;
    let kd: KernelDecision | null = null;
    let fallbackId: string | null = null;
    const did = (): string => (kd ? kd.decisionId : (fallbackId ??= mintId("dec", t))); // minted only when an audit row or a parked task needs it
    const none = hid?.gone[0];
    const notHere = (n: Named): HostError =>
      fail("permission.not_found", traceId, {
        message: n.type === "agent" ? "That agent does not exist." : notFoundLine(n.type === "thread" ? "chat" : n.type === "task" || n.type === "channel" || n.type === "automation" ? n.type : "run"),
        details: { cap: c.name, reason: "not_found" },
      });
    // One matter, one agent (lib/matter.ts): the hook says nothing about a call that sends nothing or comes from no agent
    const takeMatter = (o: { yes?: boolean; peek?: boolean }) => deps.gate?.matter?.take(c.name, input, { ...seed, trace }, { depth, ...o }) ?? Promise.resolve(null);
    const settleMatter = async (attempt: string | undefined, outcome: "sent" | "free" | "waiting" | "dropped", taskId?: string): Promise<void> => {
      if (attempt === undefined) return;
      // a try that cannot be settled stays held, as one that may have left: never a reason to fail what was done
      await deps.gate?.matter?.settle(attempt, outcome, { ...seed, trace }, taskId).catch((e: unknown) =>
        log.warn("a hold on one matter could not be settled", { cap: c.name, traceId, outcome, error: e instanceof Error ? e.message : String(e) }),
      );
    };
    const matterNo = (words: string | undefined) => fail("validation.precondition_failed", traceId, { message: words ?? "Someone else here is already writing about this.", details: { cap: c.name, reason: "matter_taken" } });
    // Every hold of this call goes through here. Under Never ask nothing waits: the call is refused, and the log says what would have waited.
    const waitOrRefuse = async (
      act: string,
      decisionId: string,
      row: AuditRow | null,
      runAs?: "person" | "checked",
    ): Promise<InvokeResult> => {
      // nobody is asked for a yes about a chat or run that is not there, also not to take something away from it; under Never ask it gets no line on the list either
      if (none !== undefined) {
        if (row) await deps.audit?.({ ...row, class: "deny", reason: "not_found" });
        throw notHere(none);
      }
      // a change to a task that waits runs as the person, past the tasks module's own check: so the words are looked at before any question about it is made
      const change = seed.principal.kind === "agent" && seed.closedWords !== true && seed.approval === undefined ? heldChange(c.name, input) : null;
      const shown = change === null ? "open" : ((await deps.taskWordsShut?.(change, seed)) ?? "open");
      if (shown === "ask" && mayBeAsked(c.name) && depth === 0 && seed.actingFor?.startsWith("usr_")) return stepsFour(c, input, askAboutWords(seed), trace, depth, true, began, hid);
      if (shown !== "open") {
        if (row) await deps.audit?.({ ...row, class: "deny", reason: "not_open_to_everyone" });
        throw fail("validation.precondition_failed", traceId, { message: notOpen("who could read this, so it was not saved"), details: { cap: c.name, reason: "not_open_to_everyone" } });
      }
      if (seed.chatMode !== "never") {
        // held before the card is made, so of two agents only one gets a card; the card keeps it until it is answered
        const mine = await takeMatter({ yes: true });
        if (mine?.result === "taken") throw matterNo(mine.words);
        // two that started in the same second both reach the card: the later one says who else is writing
        if (mine?.words) seed = { ...seed, cardNote: mine.words };
        try {
          const out = await park(...(await answerable([c, input, { ...seed, trace }, traceId, decisionId, act, row, runAs], resource)));
          await settleMatter(mine?.attempt, out.status === "held" ? "waiting" : "free", out.status === "held" ? out.taskId : undefined);
          return out;
        } catch (e) {
          await settleMatter(mine?.attempt, "free");
          throw e;
        }
      }
      await deps.audit?.({
        class: "deny",
        cap: c.name,
        v: c.v,
        principal: seed.principal.id,
        actingFor: seed.actingFor,
        decisionId,
        reason: `never_ask:${act}`,
        resource: given ? given(resource) : resource,
        traceId,
        spanId: trace.spanId,
        at: t,
        risk: c.risk,
      });
      // the list is for the person to read later: a line that cannot be written never changes the refusal
      await deps.gate?.left?.({ cap: c, input, seed: { ...seed, trace }, act }).catch((e: unknown) =>
        log.warn("a step that was refused is missing on the list of what was left undone", { cap: c.name, traceId, error: e instanceof Error ? e.message : String(e) }),
      );
      throw fail("permission.never_ask", traceId, { details: { cap: c.name, act } });
    };
    let approved = false;
    let noteGiven: ((shown: unknown) => unknown) | undefined;
    let approvedGates: readonly { act: string; approver: string }[] = [];
    // A Space automation holds nothing on the Space, so the host's own envelope for one of its steps is not judged. Every call the step makes is (nested calls have their own name and depth).
    // preAuth would not do: nested calls inherit it.
    const envelope =
      c.name === "host.hook.call.steps-core.run_step" &&
      seed.origin === "hook" &&
      (seed.depth ?? 0) === 0 &&
      seed.principal.kind === "service" &&
      seed.principal.id.startsWith("svc_");
    // A held call and its card are tied together by notes the Gate writes while it parks the call. It does so in the name of the Space's owner, who may not read the card, so it is not judged on the owner's access.
    // Nobody else gets here: the caller's name is set by ctx.call alone, and gate.park refuses everyone but the server.
    const seals =
      c.name === "tasks.working_notes.set" &&
      seed.callerCap === "gate.park" &&
      seed.callerModule === "gate" &&
      seed.origin === "gate" &&
      seed.depth === 1 &&
      seed.forwarded !== true;
    // A fact somebody takes away takes the open request to share it along (modules/memory endRequests). Whoever may erase the fact, an admin, may not see that request, so memory calling it off is not judged on their access.
    // Only calling off, never a yes, and tasks.transition lets it by for memory's own requests alone. It gives nobody a way to read the card.
    const takesBack =
      c.name === "tasks.transition" &&
      (input as { to?: unknown } | null)?.to === "canceled" &&
      seed.callerModule === "memory" &&
      (seed.depth ?? 0) > 0 &&
      seed.forwarded !== true;
    if (!seed.preAuth && !envelope && !seals && !takesBack) {
      // whose Vault the name is looked up in: the person, or the person an agent acts for
      const vaultPerson = seed.actingFor ?? (seed.principal.kind === "person" ? seed.principal.id : undefined);
      const resolveFor = itemResolver(seed);
      try {
        resource = resolveResource(c, input, seed.space, resolveFor, seed.principal);
      } catch (e) {
        // a Vault name or handle that names nothing the caller may use reads the same as one that does not exist, in words a person or an agent can act on
        // the line names the handle the caller wrote (their own input, never a value), so a failed Run says which key to bring back
        // a Vault item that names nothing: not found (404), the same answer as one the caller cannot see (below), so nobody can tell the two apart and a refusal reads as a refusal
        if (e instanceof BindingError && e.message === "no such item" && c.resource?.type === "vault_item") {
          throw fail("permission.not_found", traceId, {
            message: missingItemLine(input, e.pointer),
            details: { reason: "no_such_item", errors: [`${e.pointer}: ${e.message}`], cap: c.name },
          });
        }
        if (e instanceof BindingError)
          throw fail("validation.bad_input", traceId, {
            ...((c.resource as { self?: string }).self === "agent" && e.message === "the id is missing"
              ? { message: seed.forAgent !== undefined ? OUTSIDE_AGENT_LINE : SELF_BINDING_LINE }
              : {}),
            ...(e.message === "no such item" ? { message: missingItemLine(input, e.pointer) } : {}),
            details: { errors: [`${e.pointer}: ${e.message}`], cap: c.name },
          });
        throw e;
      }
      if (seed.principal.kind === "agent" && deps.agentReady) await deps.agentReady(seed.principal.id);
      if (resource && deps.ensureResource) await deps.ensureResource(resource);
      approved =
        seed.approval !== undefined &&
        deps.gate !== undefined &&
        deps.gate.verify(seed.approval, { cap: c, input, seed: { ...seed, trace } });
      // a call that was approved and put itself off (a mail with a waiting time) comes back on that same yes
      if (!approved && seed.laterYes !== undefined && seed.origin === "schedule")
        approved = (await deps.gate?.yesStands?.(c, input, { ...seed, trace })) === true;
      const step = await authorizeStep(c, input, seed, resource, approved, t, traceId);
      let { req, d } = step;
      const real = d;
      kd = d;
      // before anything is said, asked or run: in a chat others read, a thing that somebody there may not open is one that is not there
      if (!approved) {
        const kept = (resource !== null && opensContent(resource) && (await keptFrom(c, seed, depth, resource, real.effect !== "deny"))) || (await contentKept(c, seed, depth, input, resource)) || (await namedKept(seed, depth, input));
        if (kept) {
          await deps.audit?.({ class: "deny", cap: c.name, v: c.v, principal: seed.principal.id, actingFor: seed.actingFor, decisionId: real.decisionId, reason: real.effect === "deny" ? real.reason : "closed_in_chat", resource: given ? given(resource) : resource, traceId, spanId: trace.spanId, at: t, risk: c.risk });
          throw notInThisChat(c, traceId);
        }
      }
      // a project the caller may not view (the one question: view on the project) answers in every way like an id that names no project: what is said below is decided on such an id, the audit keeps the real reason
      // a run the caller may not view answers the same way, so nobody learns that there is work in a chat that is closed to them
      const inProject = resource?.type === "project" ? resource.id : resource?.parent?.startsWith("prj_") ? resource.parent : null;
      // and so does a task, file or folder in a project they may not view
      const place = resource?.id ?? resource?.parent; // new work names the folder it goes into
      const closedOver = d.effect === "deny" && place != null && deps.inClosedProject?.(place, seed) === true;
      // and what is kept under an agent the caller may not know of (its folder, a file in it) is not there either
      const keptAt = resource?.id ?? resource?.parent ?? null;
      const keeper = d.effect === "deny" && keptAt !== null ? deps.keptUnder?.(keptAt) : undefined;
      const inAgent = keeper !== undefined && deps.hidden?.({ type: "agent", id: keeper }, seed.principal.id, seed.actingFor) === true;
      const nowhere = keptAt?.replace(/_.*$/, `_${"0".repeat(32)}`);
      const asked =
        resource?.type === "run"
          ? { type: "run", id: resource.id }
          : inAgent
            ? { type: resource!.id === null ? "folder" : resource!.type, id: keptAt }
            : { type: "project", id: inProject };
      const shut = async (): Promise<boolean> =>
        closedOver ||
        deps.authorize({
          principal: req.principal,
          actingFor: req.actingFor,
          provider: req.provider,
          action: { perm: null, level: "view" },
          resource: asked,
          now: req.now,
        }).effect === "deny" ||
        (asked.type === "run" && (await deps.chatShut?.(asked.id!, seed)) === true);
      if (
        (asked.id || closedOver) &&
        d.effect === "deny" &&
        (await shut())
      ) {
        req = {
          ...req,
          resource:
            resource!.type === "run"
              ? { ...resource!, id: NO_RUN }
              : resource!.type === "project"
                ? { ...resource!, id: NO_PROJECT }
                : closedOver
                  ? resource!.id === null
                    ? { ...resource!, parent: noneLike(place!) }
                    : { ...resource!, id: noneLike(place!), ...(inProject === null ? {} : { parent: NO_PROJECT }) }
                  : inAgent
                    ? { ...resource!, ...(resource!.id === null ? { parent: nowhere! } : { id: nowhere! }) }
                    : { ...resource!, parent: NO_PROJECT },
        };
        d = deps.authorize(req);
      }
      // an approval covers the Gate rules this call itself met (the same act asked of the same approver), not every Gate rule of every check made inside it
      if (approved)
        approvedGates = deps
          .authorize({ ...req, approved: false })
          .obligations.flatMap((o) => (o.type === "gate" ? [{ act: o.act, approver: o.approver }] : []));
      // a self-bound call (an agent left the id out) is authorized on the Space, but the audit row and the chat answer check name what it really reaches (review S1, S4)
      const self = resource !== null && isSelfBound(c, input, seed.principal);
      const target = self ? selfTarget(c, input, seed.principal.id) : resource;
      // the audit names whose computer or browser it was even when the gateway cannot tell the computer's id yet: the agent's own
      const note = selfAuditNote(c, input, seed.principal, seed.actingFor);
      const audit = (cls: AuditRow["class"], reason: string): AuditRow => ({
        class: cls,
        cap: c.name,
        v: c.v,
        principal: seed.principal.id,
        actingFor: seed.actingFor,
        decisionId: real.decisionId,
        reason:
          d !== real && d.effect === "deny" && real.effect === "deny" ? reason.replace(d.reason, real.reason) : reason,
        resource: given ? given(resource) : resource,
        traceId,
        spanId: trace.spanId,
        at: t,
        risk: c.risk,
        ...(note ? { where: note.where, targets: note.targets } : {}),
      });
      // first, before any ask-the-person step, so no path answers a hidden item differently from a missing one (pass 2): a Vault item named by name or handle that the person cannot see answers exactly as a name that names nothing, whatever authorize said (an admin's yes on another person's Mine item
      // included: the Vault hides those too), so nobody can probe which items exist. The refusal is in the audit, for admins; nothing more comes back.
      const named =
        c.resource !== undefined &&
        "resolve" in c.resource &&
        Boolean((c.resource as { resolve?: unknown }).resolve) &&
        resource !== null &&
        resource.type === "vault_item" &&
        resource.id !== null;
      // another person's Mine item is hidden always; any other item only when the real decision (the agent and whom it acts for) is no, since a key approved for an agent through a key
      // request needs no access of the person's own (kernel throughAgent; review 12 Nov, 1)
      const hidden =
        named && vaultPerson !== undefined ? deps.vaultHidden?.(resource!.id as string, vaultPerson) : undefined;
      if (hidden === "mine" || (hidden === "other" && d.effect === "deny")) {
        await deps.audit?.(audit("deny", "vault_item_hidden"));
        const pointer = (c.resource as { id: string }).id;
        throw fail("permission.not_found", traceId, {
          message: missingItemLine(input, pointer),
          details: { reason: "no_such_item", errors: [`${pointer}: no such item`], cap: c.name },
        });
      }
      // an archived project can only be read. Said before anybody is asked for a yes, and only to who may do this there: to anybody else it is the no they always got.
      const archivedIn = c.effects !== "read" && d.effect !== "deny" ? (deps.archived?.check({ cap: c.name, input, resource, seed }) ?? null) : null;
      if (archivedIn !== null) {
        await deps.audit?.(audit("deny", ARCHIVED_REASON));
        throw fail("validation.precondition_failed", traceId, {
          message: ARCHIVED_LINE,
          details: { cap: c.name, reason: ARCHIVED_REASON, projectId: archivedIn },
        });
      }
      // a goal of a project, its chat, plan and folder are changed only by who may change the project, and named to nobody who may not open it
      // does it let somebody in, by the action's own Gate? Only an agent is asked: it goes on in its own goal, but not for that
      const agentOpens = deps.goals !== undefined && seed.principal.kind === "agent" && c.effects !== "read" && (putsLive(c.name, input) || (accessGate(c) && (deps.gate?.givesAccess === undefined || (await deps.gate.givesAccess(c, input, { ...seed, actingFor: personBehind(seed) })))));
      const goalShut = d.effect !== "deny" && (c.effects !== "read" || depth === 0) ? (deps.goals?.atDoor({ cap: c.name, input, seed, reads: c.effects === "read", opens: agentOpens }) ?? null) : null;
      if (goalShut !== null) {
        await deps.audit?.(audit("deny", "project_goal"));
        if (goalShut === "hidden") throw fail("validation.not_found", traceId, { message: "That goal does not exist.", details: { cap: c.name } });
        throw fail("validation.precondition_failed", traceId, { message: "Only somebody who can change this project can change its goals.", details: { cap: c.name, reason: "not_yours" } });
      }
      // a goal check-in acts for the owner, but what it follows may be a helper's words (ticket 776): what can not be taken back lightly is asked of the owner, on Auto too
      if (c.effects !== "read" && deps.goals?.asksFirst({ cap: c.name, seed, grave: agentOpens || c.effects === "outward" || DESTRUCTIVE.test(c.name) })) seed = { ...seed, askPerson: "always", setupGrant: undefined, askWhat: seed.askWhat ?? `${c.summary.split(";")[0]!.replace(/\.$/, "")}. A helper has written in this goal's chat` };
      const opened = c.effects !== "read" && (d.effect !== "deny" || seed.askPerson !== undefined) && seed.principal.kind === "agent" && seed.closedWords !== true ? taskShared(c.name, input) : null;
      // an agent from outside puts words in a chat: only who reads that chat counts, with the setup grant or without
      const outsideAgent = seed.principal.kind === "agent" && seed.readIn !== undefined && seed.closedWords !== true && seed.approval === undefined && depth === 0;
      const postsIn = outsideAgent && deps.chatWordsShut ? plainPost(c.name, input) : null;
      const words = postsIn !== null ? await deps.chatWordsShut!(postsIn, seed) : opened === null ? "open" : ((await deps.taskWordsShut?.(opened, seed)) ?? "open");
      // the person the agent works for may open all of it, so they can say yes; the call then runs as them
      if (words === "ask" && mayBeAsked(c.name) && depth === 0 && seed.approval === undefined && seed.actingFor?.startsWith("usr_")) return stepsFour(c, input, askAboutWords(seed), trace, depth, true, began, hid);
      if (words !== "open") {
        await deps.audit?.(audit("deny", "not_open_to_everyone"));
        throw fail("validation.precondition_failed", traceId, {
          message: notOpen("who would get this, so it was not shared"),
          details: { cap: c.name, reason: "not_open_to_everyone" },
        });
      }
      // Whose steps an older Automation's are, only its person can say, on its page: the handler takes no yes from anywhere else, so an agent is refused before anybody is asked.
      if (seed.principal.kind === "agent" && c.name === "automations.confirm_mine") {
        await deps.audit?.(audit("deny", "person_only"));
        throw fail("validation.precondition_failed", traceId, {
          message: "Only a person can say that these steps are theirs, on the automation's page, so nobody was asked. Tell them, then go on.",
          details: { cap: c.name, reason: "person_only" },
        });
      }
      // The handlers of these take only the server's own call, so an agent's direct call can never go through, with a yes or without: no card.
      if (seed.principal.kind === "agent" && depth === 0 && SERVER_ONLY.has(c.name)) {
        await deps.audit?.(audit("deny", "server_only"));
        throw fail("permission.no_grant", traceId, {
          message: "Only Vyre itself does that, so nobody was asked. Go on without it.",
          details: { cap: c.name, reason: "server_only" },
        });
      }
      // Letting another phone or computer in is done by the person who is signed in, in front of it. An agent can never do it, so its person is not asked to say yes to it.
      if (seed.principal.kind === "agent" && LETS_IN.has(c.name)) {
        await deps.audit?.(audit("deny", "person_only"));
        throw fail("permission.role_lacks_permission", traceId, {
          message: "Only a person lets another phone or computer in, from one they are signed in on, so nobody was asked. Tell them, then go on.",
          details: { cap: c.name, reason: "person_only" },
        });
      }
      if ((seed.principal.kind === "agent" || seed.forAgent !== undefined) && UPDATE_CHANGES.has(c.name)) {
        await deps.audit?.(audit("deny", "person_only"));
        throw fail("permission.role_lacks_permission", traceId, {
          message: "Only a person updates the server, in Settings, so nobody was asked. Tell them, then go on.",
          details: { cap: c.name, reason: "person_only" },
        });
      }
      // Ask the person: an outside agent stopped at what only a person does, or at a role its person holds, asks that person instead of hitting a wall. The person's own access decides, alone,
      // as it will again when the call runs on their yes; nothing here lets the agent itself past anything.
      const mustAsk = seed.askPerson === "always" && depth === 0 && seed.approval === undefined;
      // the agent itself must still be a live member that may act for this person: a suspended or removed agent, or a policy on the caller (provider label, spend), stops here as before
      const agentLive = !(d.effect === "deny" && ASK_STOPS.has(d.reason));
      // a Forum post or reply that others would read goes up without a card (owner, 26 Dec 2026). What the agent looked up is still held to those readers below, and refused, never asked
      const widerPost = (c.name === "forum.post" || c.name === "forum.reply") && d.effect === "allow" && agentLive && asksForItself(seed, depth) ? ((await deps.widerPost?.(seed, input)) ?? null) : null;
      if (widerPost !== null) {
        input = widerPost.input;
        // with card words the post waits for the person, one card each, and no yes given ahead covers it
        seed = widerPost.what === undefined ? { ...seed, postsWide: true } : { ...seed, askWhat: widerPost.what, setupGrant: undefined };
      }
      const forTable = asksForTable(c.name, seed, depth);
      // an agent that may invite by itself keeps its own card, and invites as itself
      const invite = d.effect === "deny" && d.reason === "role_lacks_permission" ? asksForInvite(c.name, input, seed, depth) : null;
      if (invite === "more") {
        await deps.audit?.(audit("deny", d.reason));
        throw fail("permission.role_lacks_permission", traceId, { message: INVITE_ASK, details: { cap: c.name, reason: d.reason } });
      }
      const forInvite = invite === "ask";
      // letting somebody in is asked every time: a yes given ahead for setting things up does not cover it
      if (forInvite) seed = { ...seed, setupGrant: undefined };
      const cardPost = widerPost?.what !== undefined && seed.chatMode !== "never";
      const ownAsk = cardPost || forTable || forInvite || asksOwnSetting(c.name, input, seed, depth);
      const asks =
        (seed.askPerson !== undefined || ownAsk) &&
        seed.principal.kind === "agent" &&
        seed.actingFor !== undefined &&
        seed.actingFor.startsWith("usr_") &&
        depth === 0 &&
        !approved &&
        seed.approval === undefined &&
        agentLive &&
        (ownAsk || seed.askPerson === "always" || (d.effect === "deny" && d.reason === "role_lacks_permission"));
      // fail closed: what the door says only a person does never runs as the agent, whatever authorize said
      if (mustAsk && !asks) {
        await deps.audit?.(audit("deny", d.effect === "deny" ? d.reason : "person_only"));
        throw fail(d.effect === "deny" ? codeForReason(d.reason) : "permission.role_lacks_permission", traceId, {
          message: "Only a person can do that here.",
          details: { cap: c.name, reason: "person_only" },
        });
      }
      // nothing is asked, held or saved about a chat or run that is not there, or is closed to the caller: the two read the same
      if (none !== undefined && (d.effect !== "deny" || asks) && !mayNameNothing(c)) {
        await deps.audit?.(audit("deny", "not_found"));
        throw notHere(none);
      }
      // the files behind a page others read: turned down with the way that works, and before any question, so nobody says yes to what is then refused
      const notBehindPage = async (): Promise<void> => {
        const behindPage = c.effects === "read" || approved ? null : await deps.pageFiles?.check({ cap: c.name, input, seed });
        if (behindPage) {
          await deps.audit?.(audit("deny", "behind_shared_page"));
          throw fail("validation.precondition_failed", traceId, {
            message: behindPage,
            details: { cap: c.name, reason: "behind_shared_page" },
          });
        }
      };
      if (d.effect !== "deny" && (await stepWordsShut(deps, c, input, seed, resource))) {
        await deps.audit?.(audit("deny", "not_open_to_everyone"));
        throw fail("validation.precondition_failed", traceId, { message: STEP_SHUT, details: { cap: c.name, reason: "not_open_to_everyone" } });
      }
      // Who may open a site is never an agent's to change, with a yes or without: it hears so here, before a card is made. Where the yes makes the call run as the person (asks), the question stays.
      // One that may not see the site (deny) gets the ordinary refusal below, so nobody learns here that it exists.
      if (seed.principal.kind === "agent" && !asks && d.effect !== "deny" && changesWhoOpens(c.name, input, (id) => deps.siteAccess?.(id))) {
        await deps.audit?.(audit("deny", "person_only"));
        throw fail("permission.no_grant", traceId, { message: ONLY_ITS_OWNER_OPENS, details: { field: "access" } });
      }
      // After reading something closed, an action that carries words to other readers (gateway/words-answered.ts, CHECKED) waits for the person's yes. A yes holds for this action on these ids, in this chat.
      // Only what the agent chose: the engine's own calls in its name (reading the model key) carry no words of its own. A yes is noted when the held call runs, one level down.
      const chosen = seed.principal.kind === "agent" && seed.origin !== "engine" && (depth === 0 || approved);
      if (deps.carriedWordsShut && chosen && seed.closedWords !== true && c.effects !== "read" && (d.effect !== "deny" || asks)) {
        // each reason to ask has its own list (gateway/words-answered.ts); a plain post has its own guest check below
        // a guest's words stay at home only when they land in the chat named: naming the guest's chat in another action is not enough
        const to = c.name === "threads.poke" ? (input as { threadId?: unknown } | null)?.threadId : undefined;
        const person = personBehind(seed);
        const forPerson = { ...seed, actingFor: person };
        const wrote = carried(c.input, input, deps.shapes, c.name);
        // speaking in a huddle is writing into its chat: the same readers, not the whole company
        const spoken = c.name === "huddles.say" ? seed.thread : undefined;
        const opens = !ANSWERED.has(c.name) && (putsLive(c.name, input) || (accessGate(c) && (deps.gate?.givesAccess === undefined || (await deps.gate.givesAccess(c, input, forPerson)))));
        const why = { closed: (opens || CHECKED.has(c.name)) && !automationAnswers(c.name, input, person, deps.shapes, deps.savedAutomation), guest: wrote.words && !GUEST_ANSWERED.has(c.name) && plainPost(c.name, input) === null, chat: typeof to === "string" ? to : (spoken ?? ""), ...(spoken === undefined ? {} : { into: spoken }) };
        // a file goes along only where the action can reach other readers
        const from = why.closed || ANSWERED.has(c.name) ? handsOn(c.name, input, opens) : undefined;
        const words = wrote.words || opens;
        // an action with a check of its own does not know of the facts memory handed over, so those are asked about here. Saving something to memory shows it to nobody new.
        // The same when only a file goes along and the call has no words: what is in that file is compared, what else was read has no part in it
        const threadId = (input as { threadId?: unknown } | null)?.threadId;
        // a question or a plan put into another chat is read there like a post
        const elsewhere = (c.name === "chat.question.ask" || c.name === "chat.plan.propose") && threadId !== seed.thread;
        const factsOnly = (ANSWERED.has(c.name) && c.name !== "memory.remember") || elsewhere || (from !== undefined && !words);
        // a task made in a chat is read by more than that chat
        const theChat = factsOnly && /^(chat|threads)\./.test(c.name) && typeof threadId === "string" ? threadId : undefined;
        const inChat = c.name === "chat.make_task" ? undefined : theChat;
        const checkedIn = ANSWERED.has(c.name) || elsewhere ? theChat : undefined;
        const said = { where: wrote.where, words: words || from !== undefined };
        // who reads the chats it goes to is part of what was agreed to: somebody who joins later was not, so it is asked again
        const chats = [...new Set([seed.thread, typeof threadId === "string" ? threadId : undefined, spoken].filter((t): t is string => t !== undefined))];
        const at = `${readPlace(seed)}\n${seed.principal.id}\n${person}\n${c.name}\n${said.where}\n${chats.map((t) => deps.chatPeople?.(t) ?? "").join(" ")}`;
        // no yes given before stands in for this, and no list names the actions: a note, a label or whatever is added later all reach the person it is closed to
        if (words && !approved && !ANSWERED.has(c.name) && (await deps.shutToAsker?.(forPerson)) === true) {
          await deps.audit?.(audit("deny", "not_open_to_asker"));
          throw fail("validation.precondition_failed", traceId, { message: CLOSED_TO_ASKER, details: { cap: c.name, reason: "not_open_to_everyone" } });
        }
        await deps.noteOwnChat?.(forPerson);
        if (said.words && approved) {
          yeses.set(at, [...new Set([...(yeses.get(at) ?? []), ...(yeses.get(question(at, input)) ?? [])])]);
          yeses.delete(question(at, input));
        }
        const seen = yeses.get(at) ?? [];
        covered = said.words ? seen : [];
        const goalId = c.name.startsWith("goals.") ? (input as { goalId?: unknown } | null)?.goalId : undefined;
        const asking = said.words && !approved && (why.closed || why.guest || factsOnly);
        const on = asking && deps.landsOn ? (person === undefined ? null : await deps.landsOn(c.name, input, forPerson, person)) : [input];
        const typeOf = (id: string): string | undefined => deps.typeOf?.(id);
        const named = on === null ? null : typeof goalId === "string" && deps.goalHeld ? goalLand(on, goalId, deps.goalHeld(goalId), typeOf, deps.meant) : wordsLand(on, resource, typeOf, deps.meant);
        const land = opens ? letIn(c.name, input, named, (id) => deps.siteAccess?.(id)) : named;
        // the facts memory handed over that count for these very words: the question names them, and a yes covers no others
        let facts: { keys: readonly string[]; words: readonly string[] } = { keys: [], words: [] };
        // a page that is not there yet is made for its person alone: the facts are asked about when it is shared
        const newPage = c.name === "sites.artifact_publish" && on?.length === 0;
        // a page only its person can open shows nobody anything new, so what was read is judged by who reads this chat, where its card and title are posted. It is judged again when the page is shared.
        const forOne = seed.thread !== undefined && person !== undefined && pageForOne(c.name, input, on, (id) => deps.theirsAlone?.(id, person, seed.principal.id) === true);
        const compared = !newPage && !forOne && (wrote.words || from !== undefined) ? { input, factsOnly, ...(from === undefined ? {} : { from }), ...(inChat === undefined ? {} : { inChat }), ...(checkedIn === undefined ? {} : { checkedIn }), ...(factsOnly && ANSWERED.has(c.name) ? { checkedBy: c.name } : {}), counted: (keys: readonly string[], words: readonly string[]) => void (facts = { keys, words }) } : {};
        let verdict = asking ? await deps.carriedWordsShut(forPerson, { ...why, closed: why.closed && !factsOnly, ...compared, ...(forOne && seed.thread !== undefined ? { inChat: seed.thread } : {}), land, seen: [...seen, ...onlyFromLook(seed.lookedFirst, c.name, input), ...backIntoGoal(c.name, input, (goal) => deps.onlyOpened?.(forPerson, goal) ?? []), ...backInto(c.name, input, deps.shapes, deps.savedAutomation)], ...(c.name === "forum.post" || c.name === "forum.reply" || c.name === "goals.report" || (factsOnly && c.name.startsWith("memory.")) ? { post: { cap: c.name, input, ...(widerPost === null ? {} : { readers: widerPost.readers }) } } : {}) }) : "open";
        // what the person ordered themselves is their yes, in every mode: the Gate still judges the send
        if (verdict === "ask" && (await deps.gate?.said?.(c, input, { ...forPerson, trace })) === true) verdict = "open";
        // A list of steps in a chat only its person reads shows nobody anything new (owner, 1 Jan 2027). This action only; a shared chat keeps the question.
        if (verdict === "ask" && c.name === "engine.steps.keep" && seed.readIn === undefined && seed.thread !== undefined && (await deps.readAlone?.(forPerson, seed.thread)) === true) verdict = "open";
        if (verdict !== "open") {
          // a rule that wants somebody else's yes for this act keeps its own question: the person's yes must not stand in for theirs
          const act = c.gate?.act;
          if (opens && !asks && d.effect !== "hold" && act !== undefined && act !== "none" && person !== undefined && ((await deps.gate?.othersDecide?.(act, seed.principal, person)) ?? null) !== null)
            return waitOrRefuse(act, d.decisionId, audit("hold", "carries_closed_words"));
          // a post others read is never asked about: the agent is told to leave it out
          const askable = verdict === "ask" && seed.approval === undefined && person !== undefined && widerPost === null;
          if (askable) {
            // the same words asked twice: the yes to either covers only what both had read
            // where the action checks what was read by itself, a yes to the facts covers the facts alone
            const reads = factsOnly && facts.words.length > 0 ? [] : (deps.carriedReads?.(forPerson) ?? []);
            // only what no yes covers yet: a yes to this question must not renew one already given
            const [q, now] = [question(at, input), [...reads, ...facts.keys].filter((r) => !seen.includes(r))];
            yeses.set(q, yeses.get(q)?.filter((r) => now.includes(r)) ?? now);
          }
          if (!askable) {
            await deps.audit?.(audit("deny", "not_open_to_everyone"));
            throw fail("validation.precondition_failed", traceId, {
              message: widerPost === null ? notOpen("who could read this, so it was not saved") : `${notOpen("who would read this post, so it was not posted")} Post it again without that part, and tell your person in one line that you left something out.`,
              details: { cap: c.name, reason: "not_open_to_everyone" },
            });
          }
          seed = { ...seed, actingFor: person, carriesClosed: true, closedFacts: facts.words, setupGrant: undefined };
          if (!asks) await notBehindPage();
          // what the door itself holds keeps its own, stricter question (a write to a mounted folder): it is asked below
          if (!asks && d.effect !== "hold") return waitOrRefuse(putsLive(c.name, input) ? liveAct(c.name) : "approve", d.decisionId, audit("hold", "carries_closed_words"));
        }
      }
      // Putting a site live that somebody else can open asks every time: before the setup grant, Auto and every lasting yes below, none of which stands in for it.
      const { siteOpenToOthers } = deps;
      if (siteOpenToOthers && chosen && !approved && (d.effect !== "deny" || asks) && liveForOthers(c.name, input, (id) => siteOpenToOthers(id, personBehind(seed)))) {
        const person = personBehind(seed);
        seed = { ...seed, actingFor: person, setupGrant: undefined };
        if (!asks) await notBehindPage();
        if (!asks && d.effect !== "hold") {
          // a rule that wants somebody else's yes for the action's own act keeps its own question
          const act = c.gate?.act;
          const theirs = act !== undefined && act !== "none" && person !== undefined && ((await deps.gate?.othersDecide?.(act, seed.principal, person)) ?? null) !== null;
          return waitOrRefuse(theirs ? act : liveAct(c.name), d.decisionId, audit("hold", "puts_site_live"));
        }
      }
      if (asks) {
        const pd = deps.authorize({ ...req, principal: seed.actingFor!, actingFor: undefined, approved: false });
        if (pd.effect === "deny") {
          await deps.audit?.(audit("deny", `asks_person:${pd.reason}`));
          throw fail(codeForReason(pd.reason), traceId, {
            message: PERSON_LACKS_ROLE_LINE,
            details: {
              cap: c.name,
              reason: "person_lacks_role",
              personReason: pd.reason,
              steps: pd.steps.map((x) => x.text),
            },
          });
        }
        // a table that could not be made after a yes (it exists, a column is not valid) is refused before the question
        // and a rule that wants somebody else's yes for what an agent sets up is not answered by this person
        if (forTable || forInvite) {
          if (forTable) await deps.gate?.applies(c, input, { ...seed, trace });
          const other = await deps.gate?.othersDecide?.(c.gate?.act ?? "authority", seed.principal, seed.actingFor!);
          if (other)
            throw fail("permission.no_grant", traceId, {
              message: `${other} approves this here, so it can not be asked for this way. The person you work for can do it themselves.`,
              details: { cap: c.name },
            });
        }
        // the setup grant: the person said yes ahead of time for this kind of call, so it runs as them now. Sends, posts and payments are never in it: they keep the Gate and the chat's rules.
        // but not where others read the words, once it has read something closed: the check on those words looks at an agent, and this call would run as the person
        if (seed.setupGrant === true && postsIn === null && KEEPS_WORDS.test(c.name) && ((await deps.taskWordsShut?.(null, seed)) ?? "open") !== "open") return stepsFour(c, input, askAboutWords(seed), trace, depth, true, began, hid);
        if (seed.setupGrant === true && c.effects !== "outward") {
          await deps.audit?.(audit("allow", "setup_grant"));
          // Setting the Space AI key puts the value the agent itself sent into a Restricted folder and answers nothing secret: the provider label (which keeps Restricted data from reaching a provider)
          // has nothing to keep from it there, so the call runs as the person alone. Every other call keeps the label.
          const keyIn = c.name === "providers.space_key.set" ? { provider: undefined } : {};
          const asPerson: CtxSeed = { ...asItsPerson(seed), ...keyIn };
          return stepsFour(c, input, asPerson, trace, depth, true, undefined, hid);
        }
        return waitOrRefuse(
          c.gate?.act && c.gate.act !== "none" ? c.gate.act : "approve",
          pd.decisionId,
          audit("hold", "asks_person"),
          forTable || forInvite ? "checked" : "person",
        );
      }
      // Every settings write starts by asking for the person (modules/settings/projections.ts, me), so an agent's own call can never succeed, with a yes or without: it is refused here, before a card is made. The few a person can be asked about were asked above, to run as that person.
      if (seed.principal.kind === "agent" && c.effects !== "read" && c.name.startsWith("settings.")) {
        await deps.audit?.(audit("deny", "person_only"));
        throw fail("permission.role_lacks_permission", traceId, {
          message:
            "Only a person changes settings, so nobody was asked. Tell them which setting to change, and to what, then go on.",
          details: { cap: c.name, reason: "person_only" },
        });
      }
      if (d.effect === "deny") {
        await deps.audit?.(audit("deny", d.reason));
        // an agent the caller may not see answers exactly like an id nobody ever made: one code, one sentence, no details, and the same as the agents module says itself. So what exists is not leaked, and
        // chat.start, a mention and a task assignee refuse both alike. Only the chat module, inside the server, is told that it is a person's own (projections.ts refuseUnseenAgents).
        // Somebody who may see the agent and not do this is told so, in the ordinary words. A private agent stays its person's own, whatever was shared.
        if (
          resource !== null &&
          resource.type === "agent" &&
          resource.id !== null &&
          ((seed.principal.kind === "person" &&
            (d.reason === "not_found" ||
              (d.reason === "no_grant" &&
                (deps.privateAgent?.(resource.id) === true || deps.hidden?.(resource, seed.principal.id, seed.actingFor) !== false)))) ||
            deps.hidden?.(resource, seed.principal.id, seed.actingFor))
        ) {
          const toChat = depth > 0 && seed.callerModule === "chat" && seed.forwarded !== true;
          throw fail("validation.not_found", traceId, {
            message: "That agent does not exist.",
            ...(toChat && deps.privateAgent?.(resource.id) ? { details: { reason: "private" } } : {}),
          });
        }
        // An agent may read a request it asked for and not change it (task-named.ts). When that is why it is refused, it is told the request waits for a person, not to ask for access.
        // It reads the request itself first, so only somebody who can read it gets this answer and nobody else learns that it exists.
        if (!approved && d.reason === "no_grant" && c.effects !== "read" && seed.principal.kind === "agent" && resource?.type === "task" && resource.id !== null) {
          const reads = await invoke("tasks.get", { taskId: resource.id }, { ...seed, trace }).then((r) => r.status === "ok", () => false);
          if (reads) await deps.gate?.refuses?.(c.name, input, { ...seed, trace });
        }
        const code = codeForReason(d.reason);
        // an agent stopped at a folder or a file its person may be able to share: the refusal names the press, so the person gets it in Needs you
        const askShare =
          d.reason === "no_grant" &&
          seed.principal.kind === "agent" &&
          seed.actingFor !== undefined &&
          resource !== null &&
          (resource.type === "folder" || resource.type === "file");
        // a role that does not reach a Vault, AI key or connection call: plain words with what to do instead (lib/vault-lines.ts)
        // (a person whose access to the Space itself is too low for the call is the same thing said another way)
        // (so is a guest making their own connection: they hold no grant on the app's connector, which hangs off the Space)
        const plain =
          seed.principal.kind === "person" &&
          (d.reason === "role_lacks_permission" ||
            (d.reason === "no_grant" &&
              (resource?.type === "space" || (resource?.type === "connection" && resource.id === null))))
            ? roleLine(c.name)
            : null;
        // a thing the caller named that the kernel found nothing for (not_found; a thing that exists above the caller's clearance answers above_clearance instead, with its own words) says which kind of thing and the name they gave (never an id), so an agent can tell the person what to look for
        const missing = d.reason === "not_found" && resource !== null ? notThere(c, input, resource) : null;
        // an agent refused for a role: say whose role is short. The agent's roles and its person's are separate (an agent never does more than its person may), and the fix differs.
        let agentLine: string | null = null;
        if (
          d.reason === "role_lacks_permission" &&
          seed.principal.kind === "agent" &&
          seed.actingFor?.startsWith("usr_") &&
          c.permission !== null
        ) {
          const person = deps.authorize({ ...req, principal: seed.actingFor, actingFor: undefined, approved: false });
          // authorize judges the agent first and the person only when the agent passed, and its last step names who it refused: the same words in both verdicts mean the person is the one short
          const personIsShort =
            person.effect === "deny" &&
            d.steps.length > 0 &&
            d.steps[d.steps.length - 1]!.text === person.steps[person.steps.length - 1]?.text;
          agentLine =
            person.effect !== "deny"
              ? c.permission === "connectors.manage"
                ? AGENT_LACKS_CONNECTORS_LINE
                : AGENT_LACKS_ROLE_LINE
              : person.reason !== "role_lacks_permission"
                ? null
                : personIsShort
                  ? PERSON_LACKS_ONLY_ROLE_LINE
                  : AGENT_AND_PERSON_LACK_ROLE_LINE;
        }
        throw fail(code, traceId, {
          details: {
            cap: c.name,
            reason: d.reason,
            steps: d.steps.map((s) => s.text),
            ...(missing?.details ?? {}),
          },
          ...(plain ? { message: plain } : {}),
          ...(plain === null && agentLine !== null ? { message: agentLine } : {}),
          ...(missing !== null ? { message: missing.message } : {}),
          ...(askShare && c.name === "files.share" ? { message: shareInstead(input) } : {}),
          ...(askShare && c.name !== "files.share"
            ? {
                message:
                  "You have not been given this. Call access_request now with the resource and level in next, without asking first: it only asks, and a person shares it with you with one press.",
                next: [
                  {
                    kind: "ask_access",
                    label: "Ask to share this",
                    action: {
                      cap: "access.request",
                      input: {
                        resource: { type: resource.type, id: resource.id },
                        level: c.effects === "read" ? "view" : "edit",
                      },
                    },
                  },
                ],
              }
            : {}),
        });
      }
      if (!approved) await deps.gate?.refuses?.(c.name, input, { ...seed, trace });
      // Files and connector authorization are separate questions: a call that reaches a connector's source folder must pass the connector's own check as well. Asked before any card: a yes would not get past it
      const guarded = deps.sourceGuard?.check({ cap: c.name, input, seed, now: t });
      if (guarded) {
        await deps.audit?.(audit("deny", guarded.reason));
        throw fail("permission.no_grant", traceId, {
          message: "This folder is the source of a connector. Changing it takes edit access to that connector as well.",
          details: { cap: c.name, reason: guarded.reason, connector: guarded.key },
        });
      }
      if (d.effect === "hold") {
        const g = d.obligations.find((o) => o.type === "gate");
        return waitOrRefuse(
          g && g.type === "gate" ? g.act : (c.gate?.act ?? "approve"),
          d.decisionId,
          audit("hold", d.reason),
        );
      }
      await notBehindPage();
      // what an agent reads for a person inside a chat is noted, so its answer is checked against everyone who reads that chat before it is posted there (seams/answer-reads.ts, gap 6)
      noteGiven = noterOf(c, seed, depth, resource === null ? null : target!, traceId, input);
    }
    // a stranger's words, carried in by an Automation's outside-started Run, never give anyone access or become a standing Automation, agent, Routine, hook or skill without a yes (lead 12 Nov)
    // and neither does a step an agent wrote; what a step's call does inside itself is not asked about again
    const asksHere = depth === 0 || (seed.step !== undefined && seed.callerModule === "steps-core");
    if (!approved && asksHere && (await deps.gate?.fromAutomationContent?.(c, seed, input).catch(() => true)) === true)
      // the question keeps the call's own act, so who may answer it and a rule an admin wrote for that act still count
      return waitOrRefuse(c.gate?.act && c.gate.act !== "none" ? c.gate.act : "approve", did(), null);
    // K6: an effect that leaves the Space with no declared Gate never runs, whoever built the capability index
    if (gateMissing(c) !== null)
      throw fail("internal.unavailable", traceId, {
        message: "That action is not available right now.",
        details: { cap: c.name, reason: "no_gate_declared" },
      });
    const forPerson = RUNS_AS_PERSON.has(c.name) && seed.principal.kind === "agent" && !approved;
    // its answer names what stands in a letter of that person: never in a chat others read, and never a step or a helper with no person in the chat
    if (forPerson && (depth !== 0 || seed.step !== undefined || !seed.thread || !seed.actingFor?.startsWith("usr_") || (await othersRead(seed, depth)))) throw notInThisChat(c, traceId);
    // another agent is on this: the second is stopped here, and one who wrote lately about something else puts it to a person, or under Never ask stops it too
    const looked = await takeMatter({ peek: true });
    if (looked?.result === "taken") throw matterNo(looked.words);
    if (looked?.result === "asks" && !approved) {
      if (seed.chatMode === "never") throw matterNo(looked.words);
      seed = { ...seed, cardNote: looked.words };
      return waitOrRefuse(c.gate?.act && c.gate.act !== "none" ? c.gate.act : "approve", did(), null);
    }
    // the capability's own Gate (spec 2.14): fail closed when a Gate is declared and nothing can park the call
    if (c.gate && c.gate.act !== "none" && !approved) {
      if (!deps.gate)
        throw fail("internal.unavailable", traceId, {
          message: "Approvals are not available right now.",
          details: { cap: c.name, act: c.gate.act },
        });
      // the Gate sees this call's own trace (the handler's ctx.trace carries the same trace id), so what it notes for the handler is found under a key both sides know, also for a top-level call that arrived with no trace
      const g = await deps.gate.applies(c, input, { ...seed, trace });
      if (g) {
        return waitOrRefuse(g.act, did(), null);
      }
    }

    // Ask first (chat mode): the Gate parks any call that is not read-only, once, at the top of the call. The approval token of the resume path skips it, as it skips the capability's own Gate.
    if (seed.chatMode === "plan" && !approved && depth === 0 && (seed.askable === true || (NOT_IN_PLAN.has(c.name) && (seed.principal.kind === "agent" || seed.forAgent !== undefined))))
      throw fail("permission.plan_mode", traceId, { details: { cap: c.name } });
    if (!approved && depth === 0 && deps.unwatched?.(c.name, seed) === true) seed = { ...seed, askFirst: true, mustAsk: true };

    // a turn that began in Ask first and is in Never ask now has nothing left to ask, except a hard local rule and what an Ask pane would send out
    const asksFirst =
      seed.chatMode === "never"
        ? seed.mustAsk === true || (seed.askFirst === true && (asked.chatMode !== "ask" || c.effects === "outward"))
        : seed.askFirst === true || (seed.askable === true && seed.chatMode === "ask");
    if (
      asksFirst &&
      !approved &&
      depth === 0 &&
      c.effects !== "read"
    ) {
      const ownReport =
        seed.mustAsk !== true && (await deps.ownTaskReport?.(c, input, seed).catch(() => false)) === true;
      if (!ownReport && (seed.mustAsk === true || !(await deps.gate?.allowed?.(c, input, seed))))
        return waitOrRefuse(c.gate?.act ?? "approve", did(), null);
    }

    if (forPerson) {
      try {
        const [, , , , , , , who] = await answerable([c, input, { ...seed, trace }, traceId, did(), c.gate?.act ?? "approve", null], resource);
        if (who === undefined) throw notInThisChat(c, traceId);
      } catch (e) {
        await deps.gate?.giveBack?.(input).catch((lost: unknown) => log.warn("a yes that was not used could not be handed back", { cap: c.name, traceId, error: lost instanceof Error ? lost.message : String(lost) }));
        throw e;
      }
      return stepsFour(c, input, asItsPerson(seed), trace, depth, true, began, hid);
    }
    // the files a Run reads are noted first, so its results stay as closed as they are (seams/run-reads.ts); not noted is not read
    if (seed.run !== undefined) await deps.runReads?.(seed.run, c.name, input);
    if (seed.run !== undefined && seed.callerModule === "steps-core" && c.effects === "write") await deps.runTouches?.(seed.run, c.name, input);
    // the read gate, before: an agent may not copy, move or send a file out of its Redacted or Not available folder (Redaction for AI)
    if (deps.agentGate) {
      const refused = await deps.agentGate.before(c.name, c.effects, input, seed, openedBy(seed, depth, approved));
      if (refused)
        throw fail(refused.code as ErrorCode, traceId, {
          message: refused.message,
          details: { cap: c.name, ...refused.details },
        });
    }
    await deps.gate?.beforeOutside?.(c, input, seed).catch((e: unknown) => {
      log.error("an outside read was stopped: its chat could not be marked", {
        cap: c.name,
        traceId,
        error: e instanceof Error ? e.message : String(e),
      });
      throw fail("internal.unavailable", traceId, { message: "That could not be read safely right now. Try again in a moment.", details: { cap: c.name, reason: "not_marked" } });
    });
    // 6 handler, with a ctx whose emit buffers events for the one commit
    // asked before the change, as for goals.get: somebody let in by it or during it counts as new
    const goalId = (input as { goalId?: unknown } | null)?.goalId;
    const goalOpenersBefore = changesGoal(c) && typeof goalId === "string" && agentIn(seed, approved ? 0 : depth) ? (deps.goalOpeners?.(goalId) ?? []) : [];
    const h = deps.handler(c.name, c.v);
    if (!h) throw fail("internal.not_implemented", traceId, { details: { cap: c.name } });
    const events: EventEnvelope[] = [];
    // what the log refused earlier goes first, so a sender who asks again is told the truth
    if (c.effects !== "read") await deps.owed?.retry();
    const owed = deps.owed?.open(c, input, seed, trace, depth) ?? null;
    // the act is cleared for what the handler calls only if the Gate really settled it: an approval for this payload, or a Gate whose `when` held for this input and a rule let it through
    // The host's own replay is settled by who is doing it: the host service with preAuth, not on anyone's standing (forwarded), running one of the few replays named in HOST_REPLAYS (the erasures a restore would bring
    // back, repeated before the Space opens). What it makes is part of it. Every other host call, a person, an agent or a tenant service gets no such cover.
    const hostOwn = seed.preAuth === true && isHostService(seed.principal) && seed.forwarded !== true && HOST_REPLAYS.has(c.name);
    const clearsAct = approved || hostOwn || (deps.gate?.whenApplied ? deps.gate.whenApplied(input) : true);
    const card = approved && seed.approvedBy !== undefined && deps.gate?.cardOf ? await deps.gate.cardOf(c, input, seed) : undefined; // cardOf answers undefined for anything it cannot read, it does not throw
    const keepYes = approved ? deps.gate?.keepYes : undefined;
    const yesFor = keepYes && (async (cap: string, later: unknown) => (cap === c.name ? keepYes(c, later, seed) : undefined));
    const outside = deps.textSource?.arriving(c, seed).outside ?? seed.outside ?? (ARRIVALS.has(c.name) || savesFromLink(c.name, input) ? c.name : undefined);
    const inner: CtxSeed = { ...seed, approvedCard: card, outside, laterYes: undefined, yesFor };
    const ctx = makeCtx(c, inner, trace, depth, events, approved ? approvedGates : undefined, clearsAct, owed);
    let output: unknown;
    const unlabelled = notLabelled(c, traceId);
    // taken and written in one step, just before it leaves: of two agents in the same second only one goes on
    const holding = await takeMatter({ yes: approved });
    if (holding && (holding.result === "taken" || (holding.result === "asks" && !approved))) {
      // a try that can not be handed back is no reason to send after all
      await Promise.resolve()
        .then(() => deps.gate?.giveBack?.(input))
        .catch((e: unknown) => log.warn("a yes could not be handed back", { cap: c.name, traceId, error: e instanceof Error ? e.message : String(e) }));
      throw matterNo(holding.words);
    }
    const notSent = async (e: unknown): Promise<never> => {
      await settleMatter(holding?.attempt, "free");
      throw e;
    };
    // K5: an effect that leaves the Space is written down as begun before it begins; if that cannot be written, it does not begin
    if (c.effects === "outward" && deps.begin)
      try {
        await deps.begin({
        class: "allow",
        cap: c.name,
        v: c.v,
        principal: seed.principal.id,
        actingFor: seed.actingFor,
        decisionId: did(),
        reason: "begun",
        resource: null,
        traceId,
        spanId: trace.spanId,
        at: now(),
        risk: c.risk,
      });
      } catch (e) {
        await notSent(e);
      }
    const startedAt = now();
    let work: TextWrite | null = null;
    try {
      work = c.effects === "read" ? null : (deps.textSource?.begin(c, input, { ...seed, outside }) ?? null);
      if (work?.madeFrom) inner.madeFrom = work.madeFrom;
    } catch (e) {
      await settleMatter(holding?.attempt, "free");
      unlabelled(e);
    }
    // asked before it runs: a check that breaks changes nothing
    const shutReport = await reportsShut(c, seed, depth, resource).catch(notSent);
    try {
      began?.(); // from here an error leaves the repeat key started (K8)
      output = await h(ctx, input); // a throw here is mapped by the outer catch: VyreErr and HostError keep their code, anything else is internal.unexpected
    } catch (e) {
      const keep = events.filter((ev) => survivors.has(ev));
      work?.failed(e, keep);
      owed?.settled();
      // only a handler that is certain nothing left frees the matter; anything else may have gone out
      if (e instanceof NoEffect || isMarkedNoEffect(e)) await settleMatter(holding?.attempt, "free");
      // refused before it went out: a person's yes this call spent is handed back, so the corrected retry is still asked for (one successful send per yes)
      await deps.gate?.giveBack?.(input).catch(() => undefined);
      // the lock on a person's own computer asks for their click: nothing was done, and the same call runs on their yes (modules/terminal/device-lock.ts)
      if (!approved && depth === 0 && seed.approval === undefined && seed.principal.kind === "agent" && deps.gate && toVyreError(e, traceId).error.details?.["reason"] === "needs_click")
        return waitOrRefuse("approve", did(), null);
      // events the handler marked afterFailure (a refused sign-in's signin.failed) are written on their own, then the error goes on; nothing else the call buffered is
      if (keep.length) {
        try {
          deps.publish?.(
            await deps.commit({ cap: c.name, v: c.v, principal: seed.principal.id, events: keep, audit: null, thread: agentChat(seed) }),
          );
        } catch (ce) {
          log.warn("after-failure events were not written", {
            cap: c.name,
            traceId,
            error: ce instanceof Error ? ce.message : String(ce),
          });
        }
      }
      if (shutReport) {
        const { error } = toVyreError(e, traceId);
        if (!refusalStands(error)) throw fail(error.code, traceId, { message: REPORT_REFUSED, details: { cap: c.name } });
      }
      // mail that is not there must sound like mail that is closed to somebody in the chat
      if (isWholeMail(c.name) && /^permission\.|\.not_found$/.test(toVyreError(e, traceId).error.code) && (await othersRead(seed, depth))) throw notInThisChat(c, traceId);
      throw resource?.type === "run" ? await closedRun(e, c, input, seed, resource, t, traceId) : e;
    }
    // a text to somebody who must not get one answers without an error: nobody got it
    await settleMatter(holding?.attempt, (output as { status?: unknown } | null | undefined)?.status === "suppressed" ? "dropped" : "sent");
    try {
      bornObjects(c, input, seed, trace, depth, events);
    } catch (e) {
      work?.failed();
      throw e;
    }
    // the label first, then the news of it: nobody is woken by a thing whose source is not saved yet
    await work?.wrote(events, output).catch((e: unknown) => {
      work?.failed();
      return unlabelled(e);
    });

    // 7 commit: events, inline projections and the audit row land together
    const finishOutput =
      SCOPED_RECORD_READS.has(c.name) && !(seed.preAuth && isHostService(seed.principal))
        ? await deps.recordAccess?.project(c.name, input, seed, output, traceId)
        : undefined;
    // an agent's change is audited like any sensitive act, so the log always says which agent did what for whom (a person's own file write is not)
    // and so is what an agent put into a step of an automation: it runs under a person's name, so the row names the agent as well
    const filler = stepAgent(seed);
    const audited =
      shouldAudit(c) || seed.auditAll === true || ((seed.principal.kind === "agent" || filler !== undefined) && c.effects !== "read");
    const targets = audited ? withAgent(auditTargets(c.name, input, output), filler) : undefined;
    const auditRow: AuditRow | null = audited
      ? {
          class: "allow",
          cap: c.name,
          v: c.v,
          principal: seed.principal.id,
          actingFor: seed.actingFor,
          decisionId: did(),
          reason: "ok",
          resource: given ? given(resource) : resource,
          traceId,
          spanId: trace.spanId,
          at: t,
          risk: c.risk,
          ...withNote(
            targets,
            fellBackNote(selfAuditNote(c, input, seed.principal, seed.actingFor), takeFallback(traceId)),
          ),
        }
      : null;
    let stored = events;
    if (events.length || auditRow) {
      const batch: CommitBatch = { cap: c.name, v: c.v, principal: seed.principal.id, events, audit: auditRow, thread: agentChat(seed), by: agentBy(seed, input, depth === 0 || approved) };
      try {
        stored = await deps.commit(batch);
      } catch (e) {
        // the rows are saved: the same events, under the same ids, are tried again (the log ignores an id it has)
        owed?.refused(async () => {
          const landed = await deps.commit(batch);
          deps.publish?.(landed);
        });
        throw e;
      }
    }
    owed?.settled();
    // 8 publish after commit
    if (stored.length) deps.publish?.(stored);
    const notice = await deps.stayedClosed?.(stored.map((e) => e.id));
    await deps.gate?.afterOutside?.(c, input, output, { ...seed, trace }).catch((e: unknown) => {
      log.error("an outside read was stopped: its chat could not be marked", { cap: c.name, traceId, error: e instanceof Error ? e.message : String(e) });
      throw fail("internal.unavailable", traceId, { message: "That could not be read safely right now. Try again in a moment.", details: { cap: c.name, reason: "not_marked" } });
    });
    // Before the answer reaches the model: a failure to mark costs the next outward act nothing it should have, so it is logged and the answer still goes. The grant check reads the mark.
    if (deps.gate?.seen && (depth === 0 || approved))
      await deps.gate.seen(c, input, output, { ...seed, trace }, t).catch((e: unknown) =>
        log.warn("the Gate did not hear what a call brought in", {
          cap: c.name,
          traceId,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
    await deps.gate?.notLeft?.(c, input, { ...seed, trace }).catch((e: unknown) =>
      log.warn("a step that was done stays on the list of what was left undone", { cap: c.name, traceId, error: e instanceof Error ? e.message : String(e) }),
    );
    let answer = finishOutput ? await finishOutput() : output;
    answer = await handBack(c, input, answer, seed, traceId, { top: depth === 0 || approved, opened: openedBy(seed, depth, approved), startedAt });
    if (noteGiven) answer = await noteGiven(answer);
    noteChangedGoal(c, seed, approved ? 0 : depth, goalId, goalOpenersBefore, answer);
    noteChangedNote(c, seed, approved ? 0 : depth, input, answer);
    noteChangedThing(c, seed, approved ? 0 : depth, input, answer);
    if (seed.run !== undefined && seed.callerModule === "steps-core" && c.effects === "read") await deps.runShown?.(seed.run, c.name, resource, answer);
    if (c.effects !== "read") deps.wroteFile?.(c.name, input, answer, agentIn(seed, approved ? 0 : depth));
    // words an agent put somewhere else take what it had read along (seams/answer-reads.ts)
    const wrote = seed.principal.kind === "agent" ? seed.principal.id : seed.forAgent;
    const from = readPlace(seed);
    if (wrote !== undefined && from !== undefined && (depth === 0 || approved) && c.effects !== "read" && carried(c.input, input, deps.shapes, c.name).words) await handOnToNamed(from, wrote, [input, answer], new Set(covered), async (to) => (await deps.readByOthers?.(seed, to)) === true);
    return { status: "ok", output: shutReport ? reportOf(answer) : answer, traceId, ...(notice === undefined ? {} : { notice }) };
  }

  const notLabelled =
    (c: CapabilityDef, traceId: string) =>
    (e: unknown): never => {
      log.error("a call was stopped: where its text came from could not be saved or read", {
        cap: c.name,
        traceId,
        error: e instanceof Error ? e.message : String(e),
      });
      throw fail("internal.unavailable", traceId, { message: "That could not be done safely right now. Try again in a moment.", details: { cap: c.name, reason: "not_labelled" } });
    };

  /** The last checks on every answer, whichever way it was made (a list of records has its own way, recordAccess.collection): what an agent may have of it, and where its words came from. */
  async function handBack(c: CapabilityDef, input: unknown, output: unknown, seed: CtxSeed, traceId: string, o: { top: boolean; opened: OpenedBy | undefined; startedAt: number }): Promise<unknown> {
    let answer = output;
    // the read gate, after: what a call an agent is behind hands back is the redacted rendition, or a refusal (Redaction for AI, seams/agent-read.ts)
    if (deps.agentGate) {
      const g = await deps.agentGate.after(c.name, c.effects, input, answer, seed, o.opened);
      if ("refuse" in g)
        throw fail(g.refuse.code as ErrorCode, traceId, {
          message: g.refuse.message,
          details: { cap: c.name, ...g.refuse.details },
        });
      answer = g.output;
    }
    // a read made on the way into a chat is checked at every depth: what it saw may be in the answer without its id (a skill read out of a folder)
    if (deps.textSource && (o.top || (seed.into !== undefined && c.effects === "read"))) await deps.textSource.read(c, input, answer, seed, o.startedAt).catch(notLabelled(c, traceId));
    return answer;
  }

  /** The person an agent's call counts for: the one it acts for, else (a night job, an automation) the one the agent belongs to. */
  function personBehind(seed: CtxSeed, asker = seed.actingFor): string | undefined {
    if (asker?.startsWith("usr_")) return asker;
    return seed.principal.kind === "agent" ? deps.agentOwner?.(seed.principal.id) : undefined;
  }

  /** Who is behind a change that no person made with their own hand. */
  function agentBy(seed: CtxSeed, input: unknown, direct: boolean): CommitBatch["by"] {
    const agent = seed.principal.kind === "agent" ? seed.principal.id : seed.forAgent;
    if (agent === undefined && seed.origin !== "mcp") return undefined;
    const asker = personBehind(seed, seed.principal.kind === "person" ? seed.principal.id : seed.actingFor);
    return asker === undefined ? undefined : { agent, asker, place: readPlace(seed), direct, input };
  }

  /** The agent that reads with this call, the person it reads for, and the chats its answer may land in. Undefined: nothing an agent reads in a chat. */
  function readerOf(c: CapabilityDef, seed: CtxSeed, depth: number): { agent: string; asker: string; places: string[] } | undefined {
    return c.effects !== "read" || NOTES_ITSELF.has(c.name) ? undefined : agentIn(seed, depth);
  }
  /** The agent that makes this call in a chat, who it works for and the chats its answer can go to. Whatever the call does: one that changes something answers with words too. */
  function agentIn(seed: CtxSeed, depth: number): { agent: string; asker: string; places: string[] } | undefined {
    // a call the setup grant runs as the person is still what the agent reads
    const asker = personBehind(seed, seed.forAgent !== undefined && seed.principal.kind === "person" ? seed.principal.id : seed.actingFor);
    if (depth !== 0 || asker === undefined) return undefined;
    const agent = seed.principal.kind === "agent" ? seed.principal.id : seed.forAgent;
    const places = notePlaces(seed);
    return agent === undefined || places.length === 0 ? undefined : { agent, asker, places };
  }

  const notInThisChat = (c: CapabilityDef, traceId: string): HostError =>
    fail("permission.not_found", traceId, { message: NOT_IN_THIS_CHAT, details: { cap: c.name, reason: "not_found" } });

  /** Does the answer of this agent go to a chat that others read? */
  async function othersRead(seed: CtxSeed, depth: number): Promise<boolean> {
    const reader = agentIn(seed, depth);
    for (const thread of reader?.places ?? []) if (await deps.readByOthers?.({ ...seed, actingFor: reader!.asker }, thread)) return true;
    return false;
  }

  /** The same for what a call names that the door has no owner for: a goal, an automation, a run, an event, a post. One that is not there is kept too, so both sound alike whatever the action would have said. Also for an action that changes something: its answer tells too. */
  async function namedKept(seed: CtxSeed, depth: number, input: unknown): Promise<boolean> {
    const reader = seed.ownLook === undefined ? agentIn(seed, depth) : undefined;
    const { namedThere, readByOthers } = deps;
    const ids = reader && namedThere && readByOthers ? namedIn(input) : [];
    if (ids.length === 0) return false;
    const { agent, asker, places } = reader!;
    for (const thread of places) {
      if (!(await readByOthers!({ ...seed, actingFor: asker }, thread))) continue;
      for (const id of ids) {
        const is = await namedThere!(asker, thread, id);
        if (is === "closed") noteLeftOut(thread, agent, asker);
        if (is !== "open") return true;
      }
    }
    return false;
  }

  /** The same for a chat, a project, a task, a file or a record that a read names without telling the door it opens it: the events about a task, the state of a chat. */
  async function contentKept(c: CapabilityDef, seed: CtxSeed, depth: number, input: unknown, asked: ResourceRef | null): Promise<boolean> {
    const { typeOf } = deps;
    if (!typeOf || c.effects !== "read") return false;
    for (const thing of contentIn(input, typeOf)) if (thing.id !== asked?.id && (await keptFrom(c, seed, depth, thing, true))) return true;
    return false;
  }

  /** Is this thing kept from the agent because people who may not open it read the chat? The person who asked hears of it in private, but only of what they may open themselves (`mayRead`: the agent may).
   *  The chat it works in and its own files are its own, and the look Vyre takes before a write is not shown to it. */
  async function keptFrom(c: CapabilityDef, seed: CtxSeed, depth: number, thing: { type: string; id: string | null }, mayRead: boolean): Promise<boolean> {
    // also for a read that notes its own answer: which posts of a project it shows says that there is one
    const reader = tellsOf(c, thing.type) ? agentIn(seed, depth) : undefined;
    const { closedThere, readByOthers } = deps;
    if (reader === undefined || seed.ownLook !== undefined || !closedThere || !readByOthers || thing.id === null) return false;
    const { agent, asker, places } = reader;
    if (places.includes(thing.id) || deps.keptUnder?.(thing.id) === agent || ownReport(c, thing, agent, places)) return false;
    const about = { type: thing.type, id: thing.id };
    // the job of the chat itself: the agent has to read it to do it. It counts as read, so what the agent answers goes to who asked, in private
    if (c.name === "tasks.get" && thing.type === "task" && mayRead && deps.chatIsFor?.(thing.id, places) === true && opens(asker, about)) return false;
    let kept = false;
    for (const thread of places) {
      if (!(await readByOthers({ ...seed, actingFor: asker }, thread)) || (await closedThere(asker, thread, [about])).length === 0) continue;
      kept = true;
      if (mayRead && opens(asker, about)) noteLeftOut(thread, agent, asker);
    }
    return kept;
  }

  /** Is this what an agent reports on a task it works on? */
  const ownReport = (c: CapabilityDef, thing: { type: string; id: string | null }, agent: string, places: readonly string[]): boolean =>
    thing.type === "task" && thing.id !== null && OWN_REPORTS.has(c.name) && deps.worksOn?.(thing.id, agent, places) === true;

  /** Such a report on a task that is closed to somebody who reads the chat: the agent hears back that it worked, and nothing that is on the task. */
  async function reportsShut(c: CapabilityDef, seed: CtxSeed, depth: number, thing: { type: string; id: string | null } | null): Promise<boolean> {
    const reader = thing === null ? undefined : agentIn(seed, depth);
    const { closedThere, readByOthers } = deps;
    if (thing === null || reader === undefined || !closedThere || !readByOthers || !ownReport(c, thing, reader.agent, reader.places)) return false;
    if (deps.keptUnder?.(thing.id!) === reader.agent) return false;
    for (const thread of reader.places)
      if ((await readByOthers({ ...seed, actingFor: reader.asker }, thread)) && (await closedThere(reader.asker, thread, [{ type: thing.type, id: thing.id }])).length > 0) return true;
    return false;
  }

  /** What an agent reads for a person inside a chat is noted, so its answer is checked against everyone who reads that chat before it is posted there (seams/answer-reads.ts, gap 6).
   *  Notes the thing the call is about, and answers with what notes everything the answer shows beside it (a search, a list) and hands back what the agent gets of it (seams/answer-names.ts). */
  function noterOf(c: CapabilityDef, seed: CtxSeed, depth: number, target: ResourceRef | null, traceId: string, input: unknown): ((shown: unknown) => unknown) | undefined {
    const reader = target === null ? undefined : readerOf(c, seed, depth);
    if (target === null || reader === undefined) return undefined;
    const { agent, asker, places } = reader;
    const note = (reads: Parameters<typeof noteReads>[1]): void => places.forEach((thread) => noteReads({ thread, agent, asker }, reads));
    const about = { type: target.type, id: target.id };
    const { ownLook } = seed;
    if (ownLook)
      return (shown) => {
        if (deps.carriedReads) lookBrings(ownLook, about, deps.carriedReads({ ...seed, actingFor: asker }));
        note([onlyItsName(ownLook, shown) ? asName(about) : about]);
        return shown;
      };
    const { typeOf } = deps;
    const fine = Object.hasOwn(ONLY_FINE, c.name) ? ONLY_FINE[c.name] : undefined;
    if (!fine) note([about]);
    if (!typeOf && !fine) return undefined;
    // taken before the goal is read: somebody let in while it is read counts as new
    const goalId = c.name === "goals.get" ? (input as { goalId?: unknown } | null)?.goalId : undefined;
    const openers = typeof goalId === "string" ? deps.goalOpeners?.(goalId) : undefined;
    return async (shown) => {
      if (fine?.(shown)) return shown;
      if (fine) note([about]);
      if (!typeOf) return shown;
      // in a chat others read, what one of them may not open is left out, so the answer can still be posted there
      let here = shown;
      let [shared, cut] = [false, false];
      for (const thread of places) {
        if (!deps.closedThere || (await deps.readByOthers?.({ ...seed, actingFor: asker }, thread)) !== true) continue;
        shared = true;
        const left = (cap: string, answer: unknown, asks: boolean) => leftIn(thread, agent, asker, cap, answer, asks);
        // mail first: the other check drops the number of a list that goes on, and a search that finds only closed mail must still say none
        const mail = await mailLeft(c, seed, depth, input, here, thread, agent, asker);
        if (mail === null) {
          noteLeftOut(thread, agent, asker);
          throw notInThisChat(c, traceId);
        }
        here = mail.answer;
        const less = c.name === "records.counts" ? await countedFor(seed, depth, traceId, input, (rows) => left("records.query", rows, false)) : await left(c.name, here, asksFor(input));
        if (less !== null) here = less.answer;
        const [lessHere, lessMail] = [less?.cut === true, mail.cut];
        cut ||= lessHere || lessMail;
        if (lessHere || lessMail) noteLeftOut(thread, agent, asker);
      }
      if (cut && asksFor(input)) here = noneFound(shown, here);
      if (shared && c.name === LOOKS_UP_MAIL) here = lookedUp(here);
      if (shared && isWholeMail(c.name)) {
        here = wholeMail(c.name, here, cut);
        if (here === null) throw notInThisChat(c, traceId);
      }
      const given = givenTo(c.name, about, here, typeOf, openToAll, seed.turn?.kind === "wake");
      note(given.reads.map((r) => (openers && r.goal === goalId ? { ...r, openers } : r)));
      return given.answer;
    };
  }

  const changesGoal = (c: CapabilityDef): boolean => c.name.startsWith("goals.") && c.name !== "goals.create" && c.effects !== "read";
  const wroteGoals = ownGoals();
  /** A change to a goal answers with the whole goal or a part of it (seams/goal-shown.ts), so it counts as opening it. `openers`: who could open it before the change.
   *  A new goal holds only what the agent wrote, and so does starting it when that shows no more (seams/own-goal.ts). */
  function noteChangedGoal(c: CapabilityDef, seed: CtxSeed, depth: number, goalId: unknown, openers: readonly string[], answer: unknown): void {
    const whole = (answer as { goal?: { id?: unknown } } | null)?.goal;
    const part = whole === undefined && typeof goalId === "string" && showsGoal(c.name, answer);
    const goal = part ? { id: goalId, ...deps.goalAt?.(goalId) } : whole;
    const wrote = c.name === "goals.create";
    const by = (wrote || changesGoal(c)) && typeof goal?.id === "string" ? agentIn(seed, depth) : undefined;
    if (!by || !deps.typeOf) return;
    const at = by.places.map((thread) => ({ thread, agent: by.agent, asker: by.asker }));
    if (wrote) return at.forEach((place) => wroteGoals.wrote(place, goal));
    const { reads } = givenTo("goals.get", { type: "space", id: seed.space }, { goal }, deps.typeOf, openToAll, false);
    // part of a goal that hangs on nothing yet: nobody can tell who may open it
    if (part && !reads.some((r) => r.goal !== undefined)) return at.forEach((place) => noteReads(place, [{ type: "*", id: null }]));
    for (const place of at) {
      const news = c.name === "goals.confirm" ? wroteGoals.news(place, goal) : null;
      noteReads(place, news ?? reads.flatMap((r) => (r.goal === undefined ? [] : [{ ...r, openers }])));
    }
  }

  /** A change answers with the thing as it is now (tellsOf), so the agent has read it: one that pinned a private note holds its words as much as one that opened it. Only the thing the call named
   *  (`{ note: { noteId } }`): what it has just made holds its own words. Read out of the answer the way a read is. */
  function noteChangedThing(c: CapabilityDef, seed: CtxSeed, depth: number, input: unknown, answer: unknown): void {
    const by = c.effects === "read" || !deps.typeOf || typeof answer !== "object" || answer === null ? undefined : agentIn(seed, depth);
    if (!by) return;
    const named = new Set(saidIn(input));
    for (const [field, shown] of Object.entries(answer as object)) {
      const own = (shown as Record<string, unknown> | null)?.["id"] ?? (shown as Record<string, unknown> | null)?.[`${field}Id`];
      if (typeof own !== "string" || !named.has(own) || !CHANGE_TELLS.has(field) || deps.keptUnder?.(own) === by.agent) continue;
      const { reads } = givenTo(c.name, { type: "space", id: seed.space }, { [field]: shown }, deps.typeOf!, openToAll, false);
      for (const thread of by.places) noteReads({ thread, agent: by.agent, asker: by.asker }, reads);
    }
  }

  /** A change to a note (a pin, a label) answers with the whole note, so it counts as opening it. A new one holds only what the agent wrote. */
  function noteChangedNote(c: CapabilityDef, seed: CtxSeed, depth: number, input: unknown, answer: unknown): void {
    if (!c.name.startsWith("notes.") || c.effects === "read" || (input as { noteId?: unknown } | null)?.noteId === undefined) return;
    const by = (answer as { note?: unknown } | null)?.note === undefined ? undefined : agentIn(seed, depth);
    if (!by || !deps.typeOf) return;
    const { reads } = givenTo("notes.get", { type: "space", id: seed.space }, answer, deps.typeOf, openToAll);
    for (const thread of by.places) noteReads({ thread, agent: by.agent, asker: by.asker }, reads);
  }

  /** An answer without what somebody who reads this chat may not open. The agent's own files are its own. */
  function leftIn(thread: string, agent: string, asker: string, cap: string, answer: unknown, asks: boolean): ReturnType<typeof withoutClosed> {
    const others = (r: { id: string | null }): boolean => r.id === null || deps.keptUnder?.(r.id) !== agent;
    return withoutClosed(cap, answer, deps.typeOf!, (things) => deps.closedThere!(asker, thread, things.filter(others)), holdsContent, asks);
  }

  /** The same for the mail in an answer: only what everybody who reads this chat may open (seams/shared-mail.ts). Null: the answer is one conversation, and that is closed to somebody. */
  async function mailLeft(c: CapabilityDef, seed: CtxSeed, depth: number, input: unknown, answer: unknown, thread: string, agent: string, asker: string): Promise<{ answer: unknown; cut: boolean } | null> {
    const closedMail = async (cap: string, asked: Record<string, unknown>): Promise<boolean> => {
      try {
        const r = await invoke(cap, asked, { ...seed, depth: depth + 1, callerCap: c.name, v: undefined });
        return r.status !== "ok" || wholeMail(cap, r.output, (await leftIn(thread, agent, asker, cap, r.output, false))?.cut === true) === null;
      } catch {
        return true; // refused or not there: never open
      }
    };
    const asks = asksFor(input);
    const less = (before: unknown, after: unknown): unknown => counted(before as Record<string, unknown>, after as Record<string, unknown>, asks);
    const mail = await mailForAll(
      answer,
      async (id) => (await deps.namedThere?.(asker, thread, id)) === "open",
      (row) => (hitUnseen(input, row) ? closedMail("inbox.thread", { conversationId: row["id"], limit: NEWEST }) : Promise.resolve(false)),
    );
    if (c.name === LOOKS_UP_MAIL && mail) {
      const shut = mail.answer === null || (await closedMail("mail.thread.get", { threadId: (input as { threadId?: unknown }).threadId }));
      return shut ? { answer: {}, cut: true } : { answer: less(answer, mail.answer), cut: mail.cut };
    }
    if (mail?.answer === null) return null;
    const here = mail ? less(answer, mail.answer) : answer;
    const threads = c.name === LISTS_THREADS ? await threadsForAll(here, (threadId) => closedMail("mail.thread.get", { threadId })) : undefined;
    return threads?.cut ? { answer: less(here, threads.answer), cut: true } : { answer: here, cut: mail?.cut === true };
  }

  const pagesOf = openPages({ now, word: () => `next_${hex(16)}` });
  /** A page of records, or of a list of mail, for a chat that others read, filled with rows everybody there may open (seams/open-pages.ts). Undefined: nobody else reads it, and it is read as always.
   *  The pages it is made of are calls inside this one, so what is done once for a call an agent makes is done here: the look at what it names, the marks on what it brought in, the note of what was read. */
  async function openRows(c: CapabilityDef, input: unknown, seed: CtxSeed, depth: number, trace: TraceContext, startedAt: number): Promise<unknown> {
    const list = Object.hasOwn(PAGED, c.name) ? PAGED[c.name] : undefined;
    const reader = list === undefined || seed.ownLook !== undefined ? undefined : readerOf(c, seed, depth);
    if (list === undefined || reader === undefined || !deps.closedThere || !deps.readByOthers || !deps.typeOf) return undefined;
    const { agent, asker, places } = reader;
    const shared: string[] = [];
    for (const thread of places) if (await deps.readByOthers({ ...seed, actingFor: asker }, thread)) shared.push(thread);
    if (shared.length === 0) return undefined;
    const { traceId } = trace;
    const resource = resolveResource(c, input, seed.space, deps.resolveItem, seed.principal);
    if ((await contentKept(c, seed, depth, input, resource)) || (await namedKept(seed, depth, input))) {
      await deps.audit?.({ class: "deny", cap: c.name, v: c.v, principal: seed.principal.id, actingFor: seed.actingFor, decisionId: `dec_${hex(16)}`, reason: "closed_in_chat", resource, traceId, spanId: trace.spanId, at: now(), risk: c.risk });
      throw notInThisChat(c, traceId);
    }
    // every call has a key of its own, and every message to the agent may be answered in a thread of its own: neither makes the next page another question. Who may see its rows is asked again for each page
    const { cursor, offset, limit, idempotencyKey: _key, ...asked } = input as { cursor?: string; offset?: number; limit?: number; idempotencyKey?: string };
    const cut = new Set<string>();
    const got = await pagesOf({
      list,
      about: stableJson([agent, asker, seed.space, c.name, asked, limit ?? null, offset ?? null]),
      limit: Math.max(1, Math.min(Math.trunc(limit ?? list.usual), MOST_ROWS)),
      offset: Math.max(0, Math.trunc(offset ?? 0)),
      cursor,
      page: async (size, from) => {
        const r = await invoke(c.name, { ...asked, limit: size, ...(from === undefined ? {} : { cursor: from }) }, { ...seed, trace, depth: depth + 1, callerCap: c.name });
        if (r.status !== "ok") throw fail("permission.needs_approval", traceId, { details: { taskId: r.taskId, cap: c.name } });
        return r.output;
      },
      left: async (rows) => {
        let here = rows;
        for (const thread of shared) {
          const mail = await mailLeft(c, seed, depth, input, here, thread, agent, asker);
          if (mail === null) throw notInThisChat(c, traceId);
          const less = await leftIn(thread, agent, asker, c.name, mail.answer, false);
          if (mail.cut || less?.cut) cut.add(thread);
          here = less?.answer ?? mail.answer;
        }
        return here;
      },
    });
    cut.forEach((thread) => noteLeftOut(thread, agent, asker));
    if (got === "lost") throw fail("validation.bad_input", traceId, { message: "That page is not there any more. Ask again from the start.", details: { errors: ["/cursor: not from this list"], cap: c.name } });
    if (got === "many") throw fail("validation.bad_input", traceId, { message: "There are too many to look through here. Ask again with a filter.", details: { errors: ["/filter: narrow it down"], cap: c.name } });
    await deps.gate?.seen?.(c, input, got, { ...seed, trace }, startedAt).catch((e: unknown) =>
      log.warn("the Gate did not hear what a call brought in", { cap: c.name, traceId, error: e instanceof Error ? e.message : String(e) }),
    );
    const found = await handBack(c, input, got, seed, traceId, { top: true, opened: openedBy(seed, depth, false), startedAt });
    const give = noterOf(c, seed, depth, resource, traceId, input);
    return give ? await give(found) : found;
  }

  /** A number names no rows, so nothing can be left out of it: the rows are read again, and only those that everybody in the chat may open are counted. */
  async function countedFor(seed: CtxSeed, depth: number, traceId: string, input: unknown, left: (rows: unknown) => Promise<{ answer: unknown; cut: boolean } | null>): Promise<{ answer: unknown; cut: boolean }> {
    const { type, filter } = input as { type?: unknown; filter?: unknown };
    let cut = false;
    const count = await countLeft(
      async (cursor) => {
        const asked = { type, ...(filter === undefined ? {} : { filter }), limit: COUNT_PAGE, ...(cursor === undefined ? {} : { cursor }) };
        const r = await invoke("records.query", asked, { ...seed, depth: depth + 1, callerCap: "records.counts", v: undefined });
        if (r.status !== "ok") throw fail("permission.needs_approval", traceId, { details: { taskId: r.taskId, cap: "records.query" } });
        return r.output;
      },
      async (rows) => {
        const less = await left(rows);
        cut ||= less?.cut === true;
        return less === null ? rows : less.answer;
      },
    );
    if (count === null) throw fail("validation.bad_input", traceId, { message: "There are too many to count here. Ask again with a filter.", details: { errors: ["/filter: narrow it down"], cap: "records.counts" } });
    return { answer: { count }, cut };
  }

  /** May this person open it, on their own grants? For mail the mailbox decides too. Every check here on who reads an agent's words asks this, so none can forget the mailbox. */
  function mayOpen(p: string, action: Parameters<typeof deps.authorize>[0]["action"], resource: FieldsRef): boolean {
    if (resource.fields) return resource.id !== null && deps.opensFields?.(p, resource.id, resource.fields, resource.fieldsOnly) === true;
    return deps.authorize({ principal: p, action, resource, now: now() }).effect === "allow" && (!isMail(resource) || deps.mailOpen?.(p, resource) === true);
  }

  /** The same, and a chat by its own rule. */
  const opens = (p: string, r: { type: string; id: string | null }): boolean =>
    mayOpen(p, { perm: null, level: "view" }, r) && ((r.type !== "thread" && r.type !== "channel") || deps.readsChat?.(p, r) === true);

  /** May every member of the company open this, each on their own grants, and a chat by its own rule? A check that cannot run says no. */
  function openToAll(r: { type: string; id: string | null }): boolean {
    try {
      const people = (deps.members ?? deps.everyone)?.() ?? [];
      return people.length > 0 && people.every((p) => opens(p, r));
    } catch {
      return false;
    }
  }

  /** A run's own tool said "not found": the run may be real and in a chat that keeps this caller out, so it answers in every way as a run that does not exist. Any other error goes on as it is. */
  async function closedRun(e: unknown, c: CapabilityDef, input: unknown, seed: CtxSeed, resource: ResourceRef, t: number, traceId: string): Promise<unknown> {
    const { error } = toVyreError(e, traceId);
    if (error.code !== "permission.not_found" || error.details !== undefined) return e;
    if (resource.id === null || (await deps.chatShut?.(resource.id, seed)) !== true) return e;
    const { d } = await authorizeStep(c, input, seed, { ...resource, id: NO_RUN }, false, t, traceId);
    if (d.effect !== "deny" || d.reason !== "not_found") return e;
    const said = notThere(c, input, resource);
    return fail("permission.not_found", traceId, {
      message: said.message,
      details: { cap: c.name, reason: d.reason, steps: d.steps.map((s) => s.text), ...said.details },
    });
  }

  /** Never a question nobody can answer (askable.ts): the capability check, run as the asker and, for an agent, as the person it acts for. */
  async function answerable(a: Parameters<typeof park>, resource: ResourceRef | null): Promise<Parameters<typeof park>> {
    const [c, input, seed, traceId] = a;
    const check = deps.askCheck?.(c.name);
    if (!check) return a;
    const ctxFor = (of: CapabilityDef, s: CtxSeed) => makeCtx(of, s, seed.trace ?? { traceId, spanId: "0".repeat(16) }, 0, []);
    // a check may name the capability its own call goes through, so that one's refusals come before the question too
    // and it may say in its own words what a yes does: the card then asks with those
    let says: string | undefined;
    const as = (s: CtxSeed) => async () => {
      const through = (await check(ctxFor(c, s), input)) as { also?: string; input?: unknown; says?: string } | undefined;
      says = through?.says;
      const next = through?.also ? deps.caps.get(through.also) : undefined;
      if (next) await deps.askCheck!(next.name)?.(ctxFor(next, s), through!.input);
    };
    const person = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    const asPerson = person ? as({ ...seed, principal: { kind: "person", id: person }, actingFor: undefined }) : null;
    if (a[7] === "person") {
      if (asPerson) await asPerson();
      return a;
    }
    const who = await whoIsAsked(traceId, as(seed), seed.principal.kind === "agent" ? asPerson : null);
    if (who === "asker") return a;
    // only where the person own call would go through without anybody else being asked
    const theirs: CtxSeed = { ...seed, principal: { kind: "person", id: person! }, actingFor: undefined };
    const pd = resource === null ? null : (await authorizeStep(c, input, theirs, resource, false, now(), traceId)).d;
    // and never where a rule wants somebody else's yes for the agent: then the agent keeps its own plain refusal
    if (pd?.effect !== "allow") await as(seed)();
    const other = await deps.gate?.othersDecide?.(a[5], seed.principal, person!);
    if (other)
      throw fail("permission.no_grant", traceId, {
        message: `${other} approves this here, so it can not be asked for this way. The person you work for can do it themselves.`,
        details: { cap: c.name },
      });
    if (says !== undefined) return [a[0], a[1], { ...a[2], askWhat: says }, a[3], a[4], a[5], a[6], "person"];
    return [a[0], a[1], a[2], a[3], a[4], a[5], a[6], "checked"];
  }

  async function park(
    c: CapabilityDef,
    input: unknown,
    seed: CtxSeed,
    traceId: string,
    decisionId: string,
    act: string,
    row: AuditRow | null,
    /** "checked": as the person too, because only the agent is short of the right: the card is the call own card, not the ask-the-person one */
    runAs?: "person" | "checked",
  ): Promise<InvokeResult> {
    if (!deps.gate)
      throw fail("internal.unavailable", traceId, {
        message: "Approvals are not available right now.",
        details: { cap: c.name },
      });
    if (row) await deps.audit?.(row);
    const p = await deps.gate.park({
      cap: c,
      input,
      seed,
      act,
      decisionId,
      traceId,
      ...(runAs ? { runAs: "person" as const } : {}),
      ...(runAs === "checked" ? { named: true } : {}),
    });
    return { status: "held", taskId: p.taskId, runId: p.runId, traceId };
  }

  /** P-H_16 and the agent-principal rule: the objects the events bring into being become resources (and an agent's, a principal) in the same commit. Pushes the births onto `events`. One place for a call and for a replay (commitEvents). */
  function bornObjects(
    c: CapabilityDef,
    input: unknown,
    seed: CtxSeed,
    trace: TraceContext,
    depth: number,
    events: EventEnvelope[],
  ): void {
    // P-H_16: every object this call created becomes a resource in the same commit, so it is authorizable at once (one place for every module)
    const births: ResourceRow[] = [];
    if (deps.resources && events.length) {
      const stays = deps.resources.refuses?.({ events, principal: seed.principal });
      if (stays) throw fail("validation.precondition_failed", trace.traceId, { message: stays, details: { cap: c.name, reason: "closed_move" } });
      for (const row of deps.resources.register({
        cap: c,
        input,
        space: seed.space,
        owner: seed.actingFor ?? seed.principal.id,
        principal: seed.principal,
        callerModule: depth > 0 ? seed.callerModule : undefined,
        events,
      })) {
        births.push(row);
        events.push(
          envelope("resource.created" as EventName, `resource/${row.id}`, row, seed, trace, depth, {
            vis: deps.resources.visOf?.(row) ?? "space",
          }) as EventEnvelope,
        );
        // What an agent makes for the person it acts for is that person's, and the agent goes on working on it: one rule for all of it (madeForGrant below).
        const made = madeForGrant(row, events, seed, deps.madeFor);
        if (made) {
          const id = `gnt_${hex(16)}`;
          events.push(
            envelope(
              "grant.created" as EventName,
              `grant/${id}`,
              {
                id,
                subject_kind: "actor",
                subject_id: seed.principal.id,
                resource_type: row.type,
                resource_id: row.id,
                level: made.level,
                by: seed.actingFor,
                ...(made.source ? { source: `made-by:${seed.principal.id}` } : {}),
              },
              seed,
              trace,
              depth,
            ) as EventEnvelope,
          );
        }
      }
    }
    if (deps.resources?.named && events.length)
      for (const g of deps.resources.named(
        { cap: c, input, space: seed.space, owner: seed.actingFor ?? seed.principal.id, principal: seed.principal, origin: seed.origin, events },
        births,
        () => `gnt_${hex(16)}`,
      ))
        events.push(envelope(g.type as EventName, `${g.entity}/${g.id}`, g.payload, seed, trace, depth) as EventEnvelope);
    if (deps.principals && events.length) {
      for (const r of deps.principals.register({
        space: seed.space,
        maker: seed.actingFor ?? seed.principal.id,
        events,
      }))
        events.push(
          envelope(r.type as EventName, `${r.entity}/${r.id}`, r.payload, seed, trace, depth) as EventEnvelope,
        );
    }
  }

  const shouldAudit = (c: CapabilityDef): boolean =>
    c.audit === "always" || (c.audit === "sensitive" && c.risk !== "low");

  /** One event envelope, stamped with the call's trace, actor and clock. `subject` is `<entity>/<id>`. */
  function envelope<T>(
    name: EventName,
    subject: string,
    payload: T,
    seed: CtxSeed,
    trace: TraceContext,
    depth: number,
    opts?: EmitOpts,
  ): EventEnvelope<T> {
    const parts = subject.split("/").filter(Boolean);
    return {
      seq: 0,
      id: mintEventId(now()),
      type: name,
      sv: 1,
      hlc: nextHlc(),
      at: now(),
      traceId: trace.traceId,
      spanId: trace.spanId,
      actor: seed.principal.id,
      ...(opts?.onBehalf ? { onBehalf: opts.onBehalf } : seed.actingFor ? { onBehalf: seed.actingFor } : {}),
      ...(seed.device ? { device: seed.device } : {}),
      ...(seed.run ? { runId: seed.run } : {}),
      ...(opts?.cause ? { cause: opts.cause } : {}),
      origin: seed.origin ?? "user",
      depth,
      entity: parts.length > 1 ? parts[parts.length - 2]! : subject,
      ...(parts.length > 1 ? { entityId: parts[parts.length - 1]! } : {}),
      label: 0,
      vis: opts?.vis ?? "space",
      enc: 0,
      payload,
    };
  }

  function makeCtx(
    c: CapabilityDef,
    seed: CtxSeed,
    trace: TraceContext,
    depth: number,
    buf: EventEnvelope[],
    approvedGates?: readonly { act: string; approver: string }[],
    clearsAct = true,
    owed: OwedCall | null = null,
  ): Ctx {
    const svc = deps.services?.(seed, c) ?? {};
    const unavailable = (what: string) => (): never => {
      throw fail("internal.not_implemented", trace.traceId, {
        details: { service: what, cap: c.name, reason: "not_set_up" },
      });
    };
    const byAgent = stepAgent(seed);
    const ctx: Ctx = {
      space: seed.space,
      principal: seed.principal,
      ...(seed.actingFor ? { actingFor: seed.actingFor } : {}),
      ...(byAgent !== undefined ? { byAgent } : {}),
      ...(seed.step?.typedBy !== undefined ? { typedBy: seed.step.typedBy } : {}),
      ...(seed.step?.read?.length ? { stepRead: seed.step.read } : {}),
      trace,
      ...(seed.once !== undefined ? { once: seed.once } : {}),
      ...(seed.stepWord !== undefined ? { stepWord: seed.stepWord } : {}),
      ...(seed.run ? { run: seed.run } : {}),
      ...(seed.thread ? { thread: seed.thread } : {}),
      ...(byHand(seed) ? { byHand: true } : {}),
      ...(seed.readIn ? { readIn: seed.readIn } : {}),
      ...(seed.turn ? { turn: seed.turn } : {}),
      origin: seed.origin ?? "user",
      depth,
      ...(seed.forwarded ? { forwarded: true } : {}),
      ...(seed.callerCap !== undefined && depth > 0 ? { callerCap: seed.callerCap } : {}),
      ...(seed.callerModule !== undefined && depth > 0 ? { callerModule: seed.callerModule } : {}),
      ...(seed.device ? { device: seed.device } : {}),
      now,
      ...(seed.sharedKey ? { sharedKey: true } : {}),
      ...(seed.enginePost && depth === 0 ? { enginePost: seed.enginePost } : {}),
      ...(seed.sessionId ? { sessionId: seed.sessionId } : {}),
      db: svc.db ?? { all: unavailable("db"), run: unavailable("db") },
      emit<T>(name: EventName, subject: string, payload: T, opts?: EmitOpts): EventEnvelope<T> {
        if (!c.emits.includes(name))
          throw fail("internal.unexpected", trace.traceId, {
            message: "Something went wrong on our side.",
            details: { cap: c.name, event: name, why: "event not declared in emits" },
          });
        const bad = deps.validateEvent?.(name, payload);
        if (bad?.length)
          throw fail("internal.unexpected", trace.traceId, {
            message: "Something went wrong on our side.",
            details: { cap: c.name, event: name, errors: bad.slice(0, 5) },
          });
        if (opts?.onBehalf !== undefined && !isHostService(seed.principal))
          throw fail("internal.unexpected", trace.traceId, {
            message: "Something went wrong on our side.",
            details: { cap: c.name, event: name, why: "only the host service may make an event on someone's behalf" },
          });
        const ev = envelope(name, subject, payload, seed, trace, depth, opts);
        buf.push(ev as EventEnvelope);
        owed?.add(ev as EventEnvelope, subject, opts);
        if (opts?.afterFailure) survivors.add(ev as EventEnvelope);
        return ev;
      },
      async call<C extends CapName>(name: C, callInput: unknown, opts?: CallOpts): Promise<unknown> {
        const key = clearsAct ? clearKey(c.gate) : null;
        const cleared = key !== null ? [...(seed.clearedActs ?? []), key] : seed.clearedActs;
        // the Gate's resume path (contract change 5): only gate.release may re-invoke a parked call, and the Gate hook says who it runs as: exactly the ask-time caller, never the approver
        const resume = c.name === "gate.release" && opts?.approvalToken !== undefined ? opts : undefined;
        let base: CtxSeed = seed;
        if (resume) {
          const known = deps.caps.get(name);
          // a request can be older than this version: what it asks for may be gone
          if (!known)
            throw fail("validation.unknown_capability", trace.traceId, {
              message: "There is no such capability.",
              details: { cap: name },
            });
          const original =
            resume.onBehalfOf && deps.gate?.resume
              ? await deps.gate.resume({
                  token: resume.approvalToken!,
                  onBehalfOf: resume.onBehalfOf,
                  cap: known,
                  input: callInput,
                })
              : null;
          if (!original)
            throw fail("permission.no_grant", trace.traceId, {
              message: "That approval cannot resume this call.",
              details: { cap: name },
            });
          if (original.closedWords === true && (await lostSight(deps.taskWordsShut, seed.space, original)))
            throw fail("permission.no_grant", trace.traceId, { message: GONE_SINCE, details: { cap: name, reason: "not_open_to_everyone" } });
          base = {
            ...seed,
            principal: original.principal,
            actingFor: original.actingFor,
            run: original.run,
            thread: original.thread,
            readIn: undefined,
            closedWords: undefined,
            yesToWords: original.closedWords === true && seed.principal.kind === "person" ? seed.principal.id : undefined,
            wordsBy: original.closedWords === true && (name as string).startsWith("tasks.") ? original.askedBy : undefined,
            askedBy: original.askedBy,
            once: original.once,
            approvedBy: seed.principal.kind === "person" ? seed.principal.id : undefined,
          };
        }
        // CallOpts.traceId: a call that continues earlier work (a provider's callback about a call a person placed) runs on that work's trace
        const nested: TraceContext =
          opts?.traceId !== undefined && /^[0-9a-f]{32}$/.test(opts.traceId) && !/^0+$/.test(opts.traceId)
            ? { ...trace, traceId: opts.traceId }
            : trace;
        const r = await invoke(name, callInput, {
          ...base,
          depth: depth + 1,
          callerCap: c.name,
          callerModule: (c as { module?: string }).module,
          callerEffects: c.effects,
          // a call somebody said yes to is still the asker's own: a yes lets it run, it does not make it the server's (lib/trust.ts isSystemCall)
          forwarded: opts?.asCaller === true || resume !== undefined ? true : undefined,
          trace: nested,
          approval: resume?.approvalToken,
          v: undefined,
          clearedActs: resume ? undefined : cleared,
          gateMode: opts?.gate ?? seed.gateMode,
          appKey: (name as string) === "vault.fill" && deps.opensForApp?.(callInput) === true ? true : undefined,
          step: opts?.step ?? withoutOnce(base.step),
          once: resume ? base.once : opts?.step?.once,
          stepWord: resume ? undefined : opts?.step?.word,
          madeFrom: opts?.madeFrom ?? base.madeFrom,
          // an agent's own read is answered into its chat, so what that read looks up on the way is checked too (another agent's skill, read out of its folder)
          into: seed.into ?? (seed.principal.kind === "agent" && c.effects === "read" ? seed.thread : undefined),
        }).catch((e: unknown) => {
          throw refusedInside(e);
        });
        if (r.status === "held")
          throw fail("permission.needs_approval", trace.traceId, { details: { taskId: r.taskId, cap: name } });
        return r.output;
      },
      authorize(action, resource): Decision {
        const d = deps.authorize({
          principal: seed.principal.id,
          actingFor: seed.actingFor,
          action,
          resource,
          provider: seed.provider,
          lent: lentIn(seed, c.name),
          named: keysNamedFor(seed),
          // only the connectors module looks again at the key of the app it is about to call
          serverTakes: seed.keyTake === true || seed.appKey === true || (action.forApp === true && APP_CALLS.test(c.name)),
          now: now(),
          ...(action.cap !== undefined ? { cap: action.cap } : {}),
          ...(action.fields !== undefined ? { fields: action.fields } : {}),
        });
        // a handler that found a thing by its words asks about it by the action's name: an archived project is the same no here as at the door
        if (
          action.cap !== undefined &&
          d.effect !== "deny" &&
          deps.archived?.check({ cap: action.cap, input: {}, resource, seed }) != null
        )
          return { effect: "deny", reason: ARCHIVED_REASON, decisionId: d.decisionId };
        if (d.effect === "hold") {
          const gates = d.obligations.flatMap((o) => (o.type === "gate" ? [o] : []));
          // the call was approved: a check inside it that meets only Gate rules that approval covered (same act, same approver) is cleared; any other Gate rule still holds, naming who decides
          if (
            approvedGates &&
            gates.length > 0 &&
            gates.every((g) => approvedGates.some((a) => a.act === g.act && a.approver === g.approver))
          )
            return { effect: "allow", reason: "ok", decisionId: d.decisionId };
          return {
            effect: "hold",
            reason: `needs_approval: ${[...new Set(gates.map((g) => g.approver))].join(", ")}`,
            decisionId: d.decisionId,
          };
        }
        // the id is minted when someone reads it (the kernel's Decision mints on first read): most checks only want the effect
        return {
          effect: d.effect,
          reason: d.reason,
          get decisionId(): string {
            return d.decisionId;
          },
        };
      },
      inSeat: (seat: SharedSeat, id: string): boolean => deps.inSeat?.(seat, id) === true,
      namedOn: (taskId: string, id: string): boolean => deps.namedOn?.(taskId, id) === true,
      ...(deps.everyone ? { everyone: () => deps.everyone!() } : {}),
      ...(deps.members ? { members: () => deps.members!() } : {}),
      readsChat: (people: readonly string[], chat: { type: string; id: string | null }): boolean => people.every((p) => deps.readsChat?.(p, chat) === true),
      nothingMissing: (people: readonly string[], record: { type: string; id: string | null }, askers: readonly string[]): boolean => deps.nothingMissing?.(people, record, askers) === true,
      aloneIn: (person: string, threadId: string, from?: string): boolean => deps.aloneIn?.(person, threadId, from) === true,
      goalProject: (goalId: string): string | undefined => deps.goals?.projectOf(goalId),
      goalShut: (id: string): boolean => deps.goals?.shut(id, seed) === true,
      staysPut: (id: string, to: string, lies?: string): string | null => deps.resources?.staysPut?.(id, to, seed.principal, lies) ?? null,
      // each person on their own grants, as no one's agent: what a chat's audience may open (lib/audience.ts). A check that cannot run says no.
      mayAll(people, action, resource): boolean {
        return people.every((p) => {
          try {
            return mayOpen(p, action, resource);
          } catch {
            return false;
          }
        });
      },
      // an agent for a person, by the same rule its own calls meet. A check that cannot run says no.
      agentMay(agentId, person, action, resource): boolean {
        try {
          return deps.authorize({ principal: agentId, actingFor: person, action, resource, now: now() }).effect === "allow";
        } catch {
          return false;
        }
      },
      async recordFieldGate(person, type, recordId, opts) {
        return (
          (await deps.recordAccess?.fieldGate?.({ principal: person }, type, recordId, trace.traceId, undefined, {
            deleted: opts?.deleted === true,
          })) ?? null
        );
      },
      vault: svc.vault ?? { fill: unavailable("vault"), use: unavailable("vault") },
      http: svc.http
        ? c.effects === "outward"
          ? svc.http
          : readOnlyHttp(
              svc.http,
              typeof deps.httpWrites === "function" ? deps.httpWrites(c) : (deps.httpWrites ?? "enforce"),
              (what) => {
                throw fail("permission.no_grant", trace.traceId, {
                  message: "This action may only read from other places. Sending needs an action that says it leaves the Space.",
                  details: { cap: c.name, reason: "read_only_http", what },
                });
              },
              (what) => deps.onHttpWrite?.({ cap: c.name, what }),
            )
        : unavailable("http"),
      log,
      schedule: svc.schedule ?? unavailable("schedule"),
      seal: svc.seal ?? { seal: unavailable("seal"), unseal: unavailable("seal") },
      ...(svc.blobs ? { blobs: svc.blobs } : {}),
      ...(seed.approvedBy ? { approvedBy: seed.approvedBy } : {}),
      ...(seed.yesToWords ? { yesToWords: seed.yesToWords } : {}),
      ...(seed.wordsBy ? { wordsBy: seed.wordsBy } : {}),
      ...(seed.postsWide ? { postsWide: true } : {}),
      ...(svc.keys && (c.name === "gate.keys.list" || c.name === "gate.keys.release") ? { keys: svc.keys } : {}),
      ...(svc.readAs ? { readAs: svc.readAs } : {}),
      ...(svc.wordsAlong ? { wordsAlong: svc.wordsAlong } : {}),
      ...(svc.moveLook ? { moveLook: svc.moveLook } : {}),
    };
    return ctx;
  }

  const commitEvents: CommitEvents = async (capName, input, seed, specs, opts) => {
    const depth = opts?.depth ?? 0;
    const c = deps.caps.get(capName);
    if (!c)
      throw fail("internal.not_implemented", seed.trace?.traceId ?? "0".repeat(32), { details: { cap: capName } });
    const trace: TraceContext = seed.trace ?? { traceId: hex(16), spanId: hex(8) };
    const events = specs.map((sp) => {
      const ev = envelope(sp.name, sp.subject, sp.payload, seed, trace, depth, sp.opts) as EventEnvelope;
      return sp.id ? { ...ev, id: sp.id } : ev;
    });
    bornObjects(c, input, seed, trace, depth, events);
    const work = deps.textSource?.begin(c, input, deps.textSource.arriving(c, seed));
    await work?.wrote(events, {}).catch((e: unknown) => {
      work.failed();
      throw e;
    });
    const stored = await deps.commit({ cap: c.name, v: c.v, principal: seed.principal.id, events, audit: null, thread: agentChat(seed) });
    if (stored.length) deps.publish?.(stored);
    return stored;
  };
  /** Whose Vault a name or handle is looked up in: the person, or the person an agent acts for. */
  function itemResolver(seed: CtxSeed): ((type: string, kind: "name" | "handle", value: string) => string | null) | undefined {
    const vaultPerson = seed.actingFor ?? (seed.principal.kind === "person" ? seed.principal.id : undefined);
    return deps.resolveItem
      ? (type: string, kind: "name" | "handle", value: string): string | null => deps.resolveItem!(type, kind, value, vaultPerson)
      : undefined;
  }

  /** The keys the person named to this agent in this chat (Req.named). */
  function keysNamedFor(seed: CtxSeed): readonly string[] | undefined {
    if (seed.thread === undefined || seed.principal.kind !== "agent" || seed.actingFor === undefined) return undefined;
    const keys = deps.namedKeys?.(seed.thread, seed.principal.id, seed.actingFor);
    return keys?.length ? keys : undefined;
  }

  /** The folder lent to an agent in this chat, for the person it works for (Req.lent). */
  function lentIn(seed: CtxSeed, cap: string): string | undefined {
    const chat = seed.folderChat ?? seed.thread;
    if (chat === undefined || seed.principal.kind !== "agent" || !LENT_CALLS.has(cap)) return undefined;
    const lent = deps.lentFolder?.(chat);
    // only while the very person who put the chat there is the one asking
    return lent !== undefined && lent.person === seed.actingFor ? lent.folder : undefined;
  }
  /** The person acting with their own hand: no agent, chat, Run or yes behind the call. */
  const byHand = (seed: CtxSeed): boolean =>
    seed.principal.kind === "person" && seed.origin !== "engine" && seed.origin !== "mcp" && seed.origin !== "terminal" &&
    [seed.forAgent, seed.thread, seed.run, seed.step, seed.approval, seed.setupGrant].every((x) => x === undefined);

  /**
   * Step 5's decision, the one path for a call (stepsFour) and for decide: the request, the facts a scoped record read adds, and the kernel's answer (for level 'member', the
   * membership answer). Nothing here writes anything.
   */
  async function authorizeStep(
    c: CapabilityDef,
    input: unknown,
    seed: CtxSeed,
    resource: ResourceRef,
    approved: boolean,
    t: number,
    traceId: string,
  ): Promise<{ req: AuthReq; d: KernelDecision }> {
    let req: AuthReq = {
      principal: seed.principal.id,
      actingFor: seed.actingFor,
      action: {
        perm: c.permission,
        level: c.level === "member" ? "view" : c.level,
        destructive: DESTRUCTIVE.test(c.name),
      },
      resource,
      provider: seed.provider,
      lent: lentIn(seed, c.name),
      named: keysNamedFor(seed),
      cap: c.name,
      input,
      spendMicros: deps.spend?.(seed.principal.id),
      approved,
      serverTakes: seed.keyTake === true || seed.appKey === true,
      now: t,
    };
    if (deps.recordAccess && SCOPED_RECORD_READS.has(c.name)) req = await deps.recordAccess.facts(c.name, input, req, traceId);
    // level 'member' (ruling 69): any role or grant in the Space is enough, so a person whose only grant is one folder can sync that folder; the handler filters rows per resource. A stranger is refused as before.
    // level 'member': membership stands in for access only. The kernel still asks that everyone is active and applies the policies, so an owner's Gate rule that names it holds it
    if (c.level === "member" && deps.membership?.(seed.principal.id, seed.actingFor)) req = { ...req, memberOnly: true };
    return { req, d: deps.authorize(req) };
  }

  /**
   * Yes only when a result read for someone else is exactly what this caller would get: the capability carries the mark that its result is the same for anyone allowed to read
   * its resource (same-for-readers.ts, default off), it reads one resolved resource with a concrete id, and step 5 allows it outright, with no Gate obligation and no row filter
   * or hidden field for the handler to apply. Everything else is no, the same no for a missing target and a hidden one. Reached only through the engine's log screening (tools/call.ts mayRead).
   */
  const decide: Decide = async (capName, input, seed) => {
    try {
      const c = deps.caps.get(capName, seed.v);
      if (!c || c.effects !== "read" || seed.preAuth || c.level === "member") return false;
      if (!SAME_FOR_ANY_READER.has(c.name) || SCOPED_RECORD_READS.has(c.name)) return false;
      // a Team-only capability in a Personal Space throws here (permission.needs_team): caught below, so a no
      deps.personal?.gate(c.name, "decide", { input, principal: seed.principal, actingFor: seed.actingFor });
      const resource = resolveResource(c, input, seed.space, itemResolver(seed), seed.principal);
      if (resource === null || resource.id === null || resource.type === "space" || resource.type === "vault_item") return false;
      const { d } = await authorizeStep(c, input, seed, resource, false, now(), "decide");
      // a scope the handler applies (a row filter, hidden fields) makes the answer depend on the reader; the level and the label ceiling are in every scope, and a marked
      // capability's handler reads neither (same-for-readers.ts)
      const narrowed = d.scope !== undefined && (d.scope.rowFilter !== null || d.scope.hiddenFields.length > 0);
      return d.effect === "allow" && !narrowed && !d.obligations.some((o) => o.type === "gate");
    } catch {
      return false;
    }
  };
  return Object.assign(invoke, { commitEvents, decide });
}

/**
 * A copy of a memory answer with the words of every person-layer item blanked (a fact's text; a page's title, subtitle, blurb and notes): what idempotency keeps for a repeat. Ids, layers and times stay,
 * so a repeated call still learns which row it made; the words are read again through the module, under the person's key.
 */
export function withoutPersonalWords(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutPersonalWords);
  if (v === null || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = withoutPersonalWords(x);
  if (o["layer"] === "person")
    for (const k of ["text", "title", "subtitle", "blurb", "notes", "snippet"])
      if (typeof out[k] === "string") out[k] = "";
  // a page answer carries its notes next to the page
  if (isPersonPage(o["page"]) && typeof out["notes"] === "string") out["notes"] = "";
  return out;
}
const isPersonPage = (p: unknown): boolean =>
  p !== null && typeof p === "object" && (p as { layer?: unknown }).layer === "person";

/** What a stored repeat of terminal.keys holds: no screen (a pasted token, `cat .env`); the app reads the screen again. */
export function withoutScreen(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  const o = v as { output?: unknown };
  if (o.output === null || typeof o.output !== "object") return v;
  const { screen: _gone, ...rest } = o.output as Record<string, unknown>;
  void _gone;
  return { ...o, output: rest };
}
/** What a stored repeat of talk.speak holds: that the sentence was spoken and how many characters it was, never the audio (about 43 KB a second, kept 30 days in the log). A repeat is told it was already spoken. */
export function withoutAudio(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  const o = v as { output?: unknown };
  if (o.output === null || typeof o.output !== "object") return v;
  const out = o.output as { characters?: unknown; requestId?: unknown };
  return { ...o, output: { spoken: true, requestId: out.requestId, characters: out.characters } };
}
/** The input of a terminal.keys call as idempotency stores it and hashes it: the typed text left out. */
export function withoutTypedKeys(input: unknown): unknown {
  if (input === null || typeof input !== "object") return input;
  const { keys: typed, ...rest } = input as Record<string, unknown>;
  return { ...rest, keys: Array.isArray(typed) ? typed.length : 0 };
}

/** An audit row's targets with the agent behind the step among them. */
function withAgent(targets: AuditTarget[] | undefined, agent: string | undefined): AuditTarget[] | undefined {
  if (agent === undefined || targets?.some((x) => x.kind === "agent" && x.id === agent)) return targets;
  return [...(targets ?? []), { kind: "agent", id: agent }];
}

/** An audit row's targets and, for a self-bound call, where it went (the note's targets join the call's own). */
function withNote(
  targets: AuditTarget[] | undefined,
  note: { where: string; targets: AuditTarget[] } | undefined,
): { targets?: AuditTarget[]; where?: string } {
  const all = [
    ...(targets ?? []),
    ...(note?.targets ?? []).filter((n) => !(targets ?? []).some((x) => x.kind === n.kind && x.id === n.id)),
  ];
  return { ...(all.length ? { targets: all } : {}), ...(note ? { where: note.where } : {}) };
}

/** A self-bound chrome call its handler sent to the agent's computer (the Space browser was not usable) is audited as that computer. */
function fellBackNote(
  note: { where: string; targets: AuditTarget[] } | undefined,
  computerId: string | undefined,
): { where: string; targets: AuditTarget[] } | undefined {
  return note && computerId && note.where.startsWith("browser:") ? { ...note, where: `computer:${computerId}` } : note;
}
/** The person's line for a Vault name that names nothing they may use. The name is read back from the input at the pointer the binder gave, only when it is shaped like a handle. */
export function missingItemLine(input: unknown, pointer: string): string {
  let at: unknown = input;
  for (const part of pointer.split("/").slice(1)) {
    const k = part.replace(/~1/g, "/").replace(/~0/g, "~");
    at = at !== null && typeof at === "object" ? (at as Record<string, unknown>)[k] : undefined;
  }
  const name = typeof at === "string" ? (at.trim().split(".")[0] ?? "") : "";
  return /^#[A-Za-z0-9_]{1,80}$/.test(name)
    ? `There is no Vault item ${name} that you can use. Check it is still in the Vault, or ask for the key.`
    : "There is no Vault item by that name that you can use. Check the name, or ask for the key.";
}
