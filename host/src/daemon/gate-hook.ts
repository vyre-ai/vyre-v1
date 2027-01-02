// The Space's Gate hook for the invoke pipeline (ARCH 4.4 step 5, 4.6; spec 2.14). It joins the pipeline to the Gate module without importing it: every question and every parked call goes
// through the capabilities the Gate module serves, called as the Space itself.
//   applies  does a Gate hold this call? gate.effective_rule decides by the strictest of the Space rule, the owner floor and the agent's own rule (a person's own act skips it unless the act
//            is a human-too kind). An answer that cannot be had stops the call: a send never goes out because the Gate was unreachable.
//   park     gate.park stores the exact call (with the payload hash below) and opens the Approve task; the hold's task id goes back to the caller.
//   verify   the sealed approval token tasks.act minted must carry the hash of exactly this call, for this caller, and not be past its expiry. gate.release then re-invokes the parked
//            call as its original caller with that token (CallOpts.approvalToken and .onBehalfOf, honoured by the pipeline for gate.release alone).
// The daemon wraps this hook with withGateNesting, so one approval covers one send and not its provider call.
import { fetches, typedIn } from "../../../lib/fetches.ts";
import { LETTER_FORM, LETTER_LOGINS } from "../../../lib/letter-asked.ts";
import { goalGives, restartGives } from "./goal-gives.ts";
import { binOf, freeInAuto, onlyHides, yesCoversStep } from "./auto-free.ts";
import { judgeable, type JudgeStep } from "./judge.ts";
import type { AsPerson } from "./auto-free.ts";
import { WORK_WITHOUT_ASKING } from "../../../lib/chat-mode.ts";
import { NEVER_ASK_SENDS } from "../../../lib/never-ask.ts";
import { KEY_CAP } from "../../../lib/key-command.ts";
import { scan } from "../../../lib/secret-scrub.ts";
import { exactUrl, hostOf, searchShowed, webTurnKey } from "../../../lib/web-turns.ts";
import { idsIn } from "../seams/text-source.ts";
import { pageAudience, type PageAudience } from "../../../lib/page-audience.ts";
import { CARRIES_MARK, GIVES_ACCESS_SET, GIVES_ACCESS_WHEN, HELD_FROM_AUTOMATION_SET } from "../../../lib/automation-content.ts";
import { canonical, sha256b64 } from "../../../kernel/src/seal/index.ts";
import { evalExpr, parseExpr } from "../../../lib/expr/expr.ts";
import { COMMAND_CAPS, OUTWARD_ACTS, heldAfterOutside, linksIn, opensIn, plainOnly, senderOf, sentFrom, targetsOf } from "../../../lib/grants.ts";
import { unknownFields } from "../../../lib/step-fields.ts";
import { declaredOnly } from "./declared-input.ts";
import { goalTerms } from "../../../lib/goal-terms.ts";
import { bringsOutside, searchCameUpEmpty, marksWhatItFinds, onlyOwnFiles } from "../../../lib/outside.ts";
import { isHostOwnService } from "../../../lib/trust.ts";
import type { Asker, ReadAs } from "./read-as.ts";
import {
  KEY_HOST_CAPS,
  carriesHandle,
  envHandles,
  exposesKeys,
  hostOfUrl,
  keyReadHost,
  heldGateFp,
  holdGateFp,
  keySendOf,
  noteApproved,
  noteGateFp,
  peekGateFp,
  protectionHolds,
  rotatesLiveSecret,
  siteKeyPairs,
  sourceKeyHost,
  sourceOfInput,
  uploadFingerprint,
  usedGateFp,
} from "../../../lib/key-target.ts";
import type { SiteFacts, SiteSource } from "../../../lib/key-target.ts";
import { resolveKeyRef } from "../seams/key-ref.ts";
import { HostError, fail } from "../routes/errors.ts";
import type { CtxSeed, GateHook } from "../invoke.ts";
import { createMatterHook } from "./matter-hook.ts";
import { authorityWhens } from "./authority-whens.ts";
import { shareAsks } from "./share-asks.ts";
import { recordTypeOf } from "../../../lib/record-type.ts";
import { backShows, makeWidens, newChangers, newReaders, pagesWiden, saveWidens } from "./save-widens.ts";
import type { MoveReach } from "./save-widens.ts";
import { alsoShown, withInside, type AlsoShown } from "../../../lib/page-files.ts";
import { hideRefusal } from "./hide-refusal.ts";
import type { MayWithAgent } from "./routine-refusal.ts";
import { recordsNamed, taskAbove } from "../gateway/task-opens.ts";
import { accessGate } from "../gateway/gives-access.ts";
import { filingTarget } from "../../../lib/filing-asked.ts";
import type { CapabilityDef, JsonSchema } from "../../../packages/contracts/src/types.ts";
import type { Ctx, ScopedDb } from "../../../packages/contracts/src/ctx.ts";

const HELD_SPACE_SETTINGS: ReadonlySet<string> = new Set(["mail.provider", "engine.space_budget", "engine.free_time", WORK_WITHOUT_ASKING]);

export interface GateHookDeps {
  /** The shapes many inputs share (registry $defs), to tell a field the capability declares from one it does not. */
  shapes?: Record<string, JsonSchema> | undefined;
  /** A read as one person (what they may see), for the list of what Auto does by itself (auto-free.ts). Absent: what needs the read asks. */
  asPerson?: AsPerson | undefined;
  /** Ask a small model, on this person's AI account, whether a step is plainly what they asked for (gate.judge). Absent: every such step asks. */
  judge?: (step: JudgeStep, person: string) => Promise<boolean>;
  /** Call a capability as the Space itself (its owner, origin "gate"), through the whole pipeline. */
  call(cap: string, input: unknown, trace?: { traceId: string; spanId: string }): Promise<unknown>;
  /**
   * What a call is parked as: the call's input with what the hold must pin (a deploy that names no commit is pinned to the branch's head at hold time, so the yes builds exactly what the card showed). The held row keeps it, so it
   * survives a restart. Absent or throwing, the call is parked as it was asked.
   */
  pin?(
    cap: string,
    input: unknown,
    seed: CtxSeed,
    /** who the held call will run as: the caller, or the person it asks */
    runsAs?: string,
  ): Promise<unknown>;
  /** ctx.seal.unseal: opens the approval token. */
  unseal(s: { keyId: string; nonce: string; bytes: string }): Uint8Array;
  now(): number;
  /** Does this person hold the role (`rol_owner`, `rol_admin`, ...)? Absent: nobody does. */
  holdsRole?(person: string, role: string): boolean;
  /**
   * Conditions a module answers itself, by the function name in a capability's `when` (for example `git.is_protected(input.branch)`, which needs the folder's git settings). The
   * expression language has no such functions, so the Gate asks the module; an evaluator that throws counts as holding, like an unreadable expression.
   */
  evaluators?: Record<
    string,
    (
      input: unknown,
      seed: Pick<CtxSeed, "principal" | "thread"> & {
        actingFor?: string | undefined;
        setupGrant?: boolean | undefined;
        preAuth?: boolean | undefined;
        trace?: CtxSeed["trace"];
        approvedBy?: string | undefined;
        origin?: string | undefined;
        step?: CtxSeed["step"];
      },
    ) => boolean | Promise<boolean>
  >;
  /** The uncleared mark from an Automation's outside-started Run ("automation:...") on any of these threads, as opposed to a page an agent read on a person's ask; null when none. */
  automationMarked?(threads: readonly string[]): string | null | Promise<string | null>;
  /** Has any of these threads ever read a stranger's words? A mark a person has since written under still counts: the words are still in the chat. */
  holdsOutside?(threads: readonly string[]): boolean;
  /** A read as one person, so a question about a page can name who will see it. */
  callAs?(cap: string, input: unknown, person: string): Promise<unknown>;
  /** Was any of these things, or anything in them, written from a stranger's words? */
  madeOutside?(ids: readonly string[]): boolean;
  /** Where else words written into this folder show up, for the names on the question. */
  alsoShown?(folderId: string): AlsoShown;
  /** Who can open this place and not this thing, for the names on the question. */
  newReaders?(from: { type: string; id: string }, place: { type: string; id: string }, asker: string): { kind: string; id: string }[];
  /** Who can change what is in this place and can only open this thing now. */
  newChangers?(from: { type: string; id: string }, place: { type: string; id: string }, asker: string): { kind: string; id: string }[];
  /** The folder at the top of the tree this one is in: a folder moved with no place named goes there. */
  topOf?(folderId: string): string | undefined;
  /** Was this thread made at or after this time (the call that names it made it)? */
  madeSince?(threadId: string, at: number): boolean;
  /** Does this person's list of what was left undone hold a step of this capability? A cheap look, so an ordinary call asks nothing. */
  hasLeft?(person: string, cap: string): boolean;
  /** The held row an approval names (the host owns modules.db): who asked, whom for, run and thread, the stored payload hash and its state. Null when there is none. */
  /** What a capability that can go out without saying so does on this call: the act and where it goes. Null when this call stays here. */
  /** What a held call points at, as it is now (the gate module's standsFor): the mark is compared when a job comes back on a yes. */
  stands?: ((who: Asker, cap: string, input: unknown) => Promise<{ mark: string; unread: boolean }>) | undefined;
  outward?(cap: string, input: unknown): { act: string; targets: string[] } | null;
  /** the private tasks this call would open to somebody (gateway/task-opens.ts) */
  tasksOpened?(input: unknown): string[];
  /** The chat's mode now, for this person: the strictest of the thread and the threads above it. */
  mode?(id: string, person?: string): "auto" | "ask" | "plan" | "never" | undefined;
  /** A thread and the threads above it, nearest first: a Job works under the chat that asked for it. */
  threads?(id: string): string[];
  /** The state of the hold behind this task, as stored. */
  holdState?(taskId: string): string | undefined;
  hold(id: string): {
    state: string;
    principalKind: string;
    principalId: string;
    actingFor?: string | undefined;
    run?: string | undefined;
    thread?: string | undefined;
    askedBy?: string | undefined;
    once?: string | undefined;
    /** its card warned that it may carry words not everyone can open */
    closedWords?: boolean | undefined;
    payloadHash: string;
  } | null;
}

/** What an approval is bound to: this capability and version, this input and the caller and whom it acts for: a resumed call runs as exactly that ask-time pair, so an approval can never widen what the caller may do. gate.park stores it; the token carries it; verify recomputes it. */
export function payloadHash(
  cap: Pick<CapabilityDef, "name" | "v">,
  input: unknown,
  seed: Pick<CtxSeed, "principal" | "actingFor">,
): string {
  return sha256b64(
    canonical({
      cap: cap.name,
      v: cap.v,
      input,
      principal: { kind: seed.principal.kind, id: seed.principal.id },
      actingFor: seed.actingFor ?? null,
    }),
  );
}

const unb64url = (s: string): string => Buffer.from(s, "base64url").toString("utf8");

/** The page a held write is about, and who can see it already, for the question's words. Read as the person it is done for; unread, the question keeps its plain words. */
async function pageCard(d: GateHookDeps, cap: string, input: unknown, seed: Pick<CtxSeed, "principal" | "actingFor">): Promise<PageAudience | null> {
  const i = (input ?? {}) as { siteId?: unknown };
  const writes = cap === "sites.artifact_publish" || cap === "sites.update";
  const id = cap === "sites.publish" ? i.siteId : undefined;
  const person = seed.actingFor ?? seed.principal.id;
  if (!d.callAs || !person.startsWith("usr_") || (!writes && typeof id !== "string")) return null;
  const read = (name: string, x: unknown): Promise<unknown> => d.callAs!(name, x, person);
  try {
    if (writes) return await pageAudience(read, input, person, seed.principal.id, d.alsoShown);
    const got = (await read("sites.get", { siteId: id })) as { site?: { name?: unknown } } | null;
    return typeof got?.site?.name === "string" ? { name: got.site.name, seenBy: [] } : null;
  } catch {
    return null;
  }
}

/** The file or folder a held move or copy would open to more people, and who they are, for the question's words. Read as the person it is done for; unread, the question keeps its plain words. */
async function opensCard(d: GateHookDeps, cap: string, input: unknown, seed: Pick<CtxSeed, "principal" | "actingFor">): Promise<PageAudience | null> {
  const i = (input ?? {}) as Record<string, unknown>;
  const type = typeof i["fileId"] === "string" ? "file" : "folder";
  const id = i[`${type}Id`];
  const to = i["toFolderId"] ?? i["toParentId"] ?? i["parentId"] ?? (cap === "files.folder.move" && typeof id === "string" ? d.topOf?.(id) : undefined);
  const person = seed.actingFor ?? seed.principal.id;
  if (!d.callAs || !d.newReaders || typeof to !== "string" || typeof id !== "string" || !person.startsWith("usr_")) return null;
  try {
    const readers = d.newReaders({ type, id }, { type: "folder", id: to }, person);
    // nobody new opens it: then it is about who can change it there. A copy leaves the first one as it is
    const seenBy = readers.length > 0 || cap === "files.copy" ? readers : (d.newChangers?.({ type, id }, { type: "folder", id: to }, person) ?? []);
    if (seenBy.length === 0) return null;
    const got = (await d.callAs(type === "file" ? "files.get" : "files.folder.get", { [`${type}Id`]: id }, person)) as Record<string, { name?: unknown } | undefined> | null;
    const name = got?.[type]?.name;
    return typeof name === "string" ? { name, seenBy } : null;
  } catch {
    return null;
  }
}
const OPENS_BY_MOVING = new Set(["files.move", "files.copy", "files.restore", "files.folder.move", "folders.move"]);

/**
 * The capability's own `when` (spec 2.14): the Gate asks only when the expression holds for this call, over `actor` (who calls) and `input`. No `when` means always. An expression the
 * evaluator cannot read or run counts as holding: a send is asked about, never let through because a condition was unreadable.
 */
export function whenHolds(when: string | undefined, input: unknown, seed: Pick<CtxSeed, "principal">): boolean {
  if (when === undefined) return true;
  try {
    const v: unknown = evalExpr(parseExpr(when), {
      values: { actor: { kind: seed.principal.kind, id: seed.principal.id }, input: input ?? {} },
    });
    return v === null || v === undefined ? true : Boolean(v);
  } catch {
    return true;
  }
}

/** `fn.name(input.field)`: a condition the module behind `fn.name` evaluates. */
const MODULE_WHEN = /^\s*([a-z_]+\.[a-z_]+)\(\s*input(?:\.[A-Za-z_]+)*\s*\)\s*$/;

/** The refusals an evaluator chose to make, by identity: nothing a caller sends, and no error an inner call builds from caller input (which could carry any field), can be on this list. */
const REFUSALS = new WeakSet<object>();
export function markRefusal<T extends object>(e: T): T {
  REFUSALS.add(e);
  return e;
}
/** A refusal the key rule chose to make: the very error it marked, whatever class it is. */
export function isMarkedRefusal(e: unknown): boolean {
  return typeof e === "object" && e !== null && REFUSALS.has(e);
}

/**
 * A condition's answer about the call, and about the call without the fields its capability does not declare: the handler never reads those, so they may not talk a question away. Either yes is a yes,
 * and a shape that cannot be read is one too.
 */
async function eitherWay(
  d: Pick<GateHookDeps, "shapes">,
  cap: Pick<CapabilityDef, "input">,
  input: unknown,
  ask: (input: unknown) => Promise<boolean>,
): Promise<boolean> {
  if (await ask(input)) return true;
  if (!cap.input) return false;
  let plain: Record<string, unknown> | null;
  try {
    plain = declaredOnly(input, cap.input, d.shapes);
  } catch {
    return true;
  }
  return plain !== null && (await ask(plain));
}

async function appliesWhen(
  d: Pick<GateHookDeps, "evaluators">,
  when: string | undefined,
  input: unknown,
  seed: Pick<CtxSeed, "principal" | "thread"> & {
    actingFor?: string | undefined;
    setupGrant?: boolean | undefined;
    preAuth?: boolean | undefined;
    trace?: CtxSeed["trace"];
    origin?: string | undefined;
    step?: CtxSeed["step"];
  },
): Promise<boolean> {
  const fn = when === undefined ? undefined : MODULE_WHEN.exec(when)?.[1];
  const evaluate = fn === undefined ? undefined : d.evaluators?.[fn];
  if (!evaluate) return whenHolds(when, input, seed);
  try {
    return await evaluate(input, seed);
  } catch (e) {
    // a refusal the condition itself marked (details.refusal: an agent that may not use the key at all) is the answer; every other failure, a HostError from an inner call included, holds
    if (isMarkedRefusal(e)) throw e;
    return true;
  }
}

export { KEY_HOST_CAPS, carriesHandle, exposesKeys, keySendOf, siteKeyPairs, sourceKeyHost };

/** The step as the Gate keeps it and a card shows it: without what an agent had read, which can name private things. */
const stepForGate = ({ read: _read, typedBy: _typedBy, word: _word, ...step }: NonNullable<CtxSeed["step"]>): NonNullable<CtxSeed["step"]> => step;
type ChosenBy = NonNullable<NonNullable<CtxSeed["step"]>["chosen"]>;
interface Claims {
  v?: unknown;
  hash?: unknown;
  exp?: unknown;
  hold?: unknown;
}
function claimsOf(d: Pick<GateHookDeps, "unseal">, token: string): Claims | null {
  if (!token.startsWith("apv_")) return null;
  try {
    return JSON.parse(
      new TextDecoder().decode(
        d.unseal(JSON.parse(unb64url(token.slice(4))) as { keyId: string; nonce: string; bytes: string }),
      ),
    ) as Claims;
  } catch {
    return null;
  }
}

/** Thread ids a call's output names (a new task's thread, a helper's, a crew job's, a chat it started), a level or two deep. */
function threadsIn(output: unknown): string[] {
  const out = new Set<string>();
  const look = (v: unknown, depth: number): void => {
    if (v === null || typeof v !== "object" || depth > 3) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 50)) look(x, depth + 1);
      return;
    }
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if ((k === "threadId" || k === "workerThread") && typeof x === "string" && x.startsWith("thr_")) out.add(x);
      else if (typeof x === "object") look(x, depth + 1);
    }
  };
  look(output, 0);
  return [...out];
}

/** The caller before sign-in (preauth.ts) is a no-one actor named by source address, and only the anonymous and pending capabilities (sign-in, the claim of a fresh Space, a join) can be called as it. Each proves itself
 * by its own credential (a password, the one-time code, a token), so it is not an outside actor the Gate waits on: held, it would stop the first sign-in of every Space. */
const PREAUTH_ACTOR = /^act_(anon|pending)_[0-9a-f]+$/;

/** Who the Gate waits on for this call: actorLike, except the caller the gateway itself resolved before sign-in (seed.preAuth, set only for the anonymous and pending capabilities) under its preauth id. The id alone is not enough: a form visitor or a link holder is also act_anon_*, and the flag is what says the call arrived on a capability that proves itself. */
export function heldCaller(seed: { principal: { kind: string; id: string }; preAuth?: boolean | undefined }): boolean {
  if (seed.preAuth === true && seed.principal.kind === "actor" && PREAUTH_ACTOR.test(seed.principal.id)) return false;
  return actorLike(seed.principal);
}

/** An agent, an outside actor, or any service that is not one the host itself runs (an allow-list: a tenant's, a legacy or an unknown service id is held; svc_host, svc_engine, svc_sync are not). */
export function actorLike(p: { kind: string; id: string }): boolean {
  return (
    p.kind === "agent" ||
    p.kind === "actor" ||
    (p.kind === "service" && !isHostOwnService({ kind: "service", id: p.id }))
  );
}

const FILES_PRIVATE = "tasks.files_private(input)";
const UPDATE_ASKS = "tasks.update_asks(input)";
/** Every task a call opens, each with the project it goes to, as a person's ask names them. All of them must be asked for, so a task under the named one that would open too is not. Two projects at once, or a task put under another, match no ask. */
const filingTargets = (input: unknown, opened: readonly string[]): string[] => {
  const named = recordsNamed(input);
  return named.length === 1 && taskAbove(input) === undefined ? opened.map((id) => filingTarget(id, named[0]!)) : [];
};

const PERSONAL_SPACE = Symbol("personal space");

/**
 * Approving a hold is a person's act and nothing else's (review of the authority classification, D7-2): no rule of any scope, and not the any-target rule, ever covers a capability in its
 * hold-approval form, so an agent that was given a rule cannot approve a hold it raised, or one raised by an agent it acts for.
 */
export const approvesAHold = (cap: { gate?: { when?: string } | undefined }): boolean =>
  /^tasks\.(act_decides|approves_hold)\(/.test(cap.gate?.when ?? "");

/**
 * Scope `code` (installing plugins, hooks, MCP servers or their config) can never be freed for an agent: no rule of any scope, and not the any-target rule, covers it, so only a person does it.
 * The same shape as a hold approval: the hook never asks the rules, and alwaysCovered refuses as a second layer.
 */
/** A yes to one of these is for one call: no rule, mode or earlier grant stands in for it. A saved key in a command, a file move an ask-first terminal rule covers, and removing a person: that hands over all they own, and its handler refuses it without a person's yes. */
const EVERY_TIME: ReadonlySet<string> = new Set([KEY_CAP, "terminal.file.allow", "members.remove"]);
export const asksEveryTime = (cap: { name: string }): boolean => EVERY_TIME.has(cap.name);
/** An agent putting a form on the open web by itself takes a person's press each time: a "send" they typed about something else, or a standing yes for sends, never covers it. An automation's own step keeps the author's yes. */
export const agentPublishes = (cap: { name: string }, seed: { principal: { kind: string }; step?: unknown }): boolean =>
  cap.name === "forms.publish" && seed.principal.kind === "agent" && !seed.step;

export const isCodeScope = (cap: { gate?: { scope?: string } | undefined }): boolean => cap.gate?.scope === "code";

export function createGateHook(d: GateHookDeps): GateHook {
  // the card of a Kit install, by the hash of the held call: its code steps and a hash of the sheet they came from
  const cardAtAsk = new Map<string, { keys: string[]; sheetHash: string }>();
  const sheetOf = async (cap: CapabilityDef, input: unknown): Promise<{ keys: string[]; sheetHash: string } | null> => {
    if (cap.gate?.when !== "kits.brings_code(input)") return null;
    const i = (input ?? {}) as { kitId?: unknown; templateId?: unknown };
    const got = (await d.call("kits.install_sheet", { kitId: i.kitId ?? i.templateId }).catch(() => null)) as { sheet?: { codeSteps?: unknown } } | null;
    if (!got?.sheet) return null;
    const keys = Array.isArray(got.sheet.codeSteps) ? got.sheet.codeSteps.filter((k): k is string => typeof k === "string") : [];
    return { keys, sheetHash: sha256b64(canonical(got.sheet)) };
  };
  const threads = (id: string): string[] => d.threads?.(id) ?? [id];
  // A link the person gave, or one found on a page already read, is a read. One the model put together can carry anything in its address, so it is outward (chat design, hole 2).
  const composed = async (input: unknown, seed: Pick<CtxSeed, "principal" | "thread">): Promise<boolean> => {
    if (seed.principal.kind === "person") return false;
    const url = (input as { url?: unknown } | null)?.url;
    if (typeof url !== "string" || !seed.thread) return true;
    const r = (await d.call("gate.links.known", { url, threads: threads(seed.thread) })) as { known?: unknown } | null;
    return r?.known !== true;
  };
  // automations.draft_connector opens its docs address only when no document and no app name came with it (handlers/draft-connector.ts): that opening is a read of a link like any other
  const drafts = async (input: unknown, seed: Pick<CtxSeed, "principal" | "thread">): Promise<boolean> => {
    const i = (input ?? {}) as { docsUrl?: unknown; app?: unknown; document?: { openapi?: unknown; paths?: unknown; webhooks?: unknown } | null };
    const pasted = i.document?.openapi !== undefined || i.document?.paths !== undefined || i.document?.webhooks !== undefined;
    return !pasted && typeof i.app !== "string" && typeof i.docsUrl === "string" ? composed({ url: i.docsUrl }, seed) : false;
  };
  const conditions = { evaluators: { ...d.evaluators, "links.is_composed": composed, "links.draft_opens": drafts } } as Pick<
    GateHookDeps,
    "evaluators"
  >;
  const opensOf = (input: unknown): { opens?: string[] } => {
    const opens = opensIn(input);
    return opens ? { opens } : {};
  };
  const always = (
    cap: CapabilityDef,
    seed: CtxSeed,
    input: unknown,
    scope: string | undefined = cap.gate?.scope,
  ): { person: string; agentId: string; threads: string[]; cap: string; scope?: string; plain: boolean; sender?: string; from?: string; opens?: string[] } | undefined =>
    seed.actingFor?.startsWith("usr_") && seed.principal.kind === "agent" && !approvesAHold(cap) && !isCodeScope(cap) && !asksEveryTime(cap) && !agentPublishes(cap, seed)
      ? {
          person: seed.actingFor,
          agentId: seed.principal.id,
          threads: seed.thread ? threads(seed.thread) : [],
          cap: cap.name,
          plain: plainOnly(cap.name, input),
          ...(senderOf(input) ? { sender: senderOf(input) } : {}),
          ...(sentFrom(input) ? { from: sentFrom(input) } : {}),
          ...opensOf(input),
          // an authority capability names its scope, so a rule for one scope frees only that scope
          ...(cap.gate?.act === "authority" && scope ? { scope } : {}),
        }
      : undefined;
  /** Why an edit of a task waits: it opens a private task, it changes the words of somebody else's request, or both. What cannot be read counts as yes. */
  const editAsks = async (cap: CapabilityDef, input: unknown, seed: Parameters<NonNullable<GateHookDeps["evaluators"]>[string]>[1]): Promise<{ opens: boolean; rewords: boolean }> => {
    const yes = async (name: string): Promise<boolean> => {
      try {
        return await eitherWay(d, cap, input, async (i) => (await d.evaluators?.[name]?.(i, seed)) ?? true);
      } catch {
        return true; // it waits for a person, as in appliesWhen
      }
    };
    return { opens: await yes("tasks.files_private"), rewords: await yes("tasks.rewords") };
  };
  /** The standing yes that covers an edit of a task: moving it is a change of access, anything else of rules, and no yes for one of them covers an edit that does both. */
  const editScope = (e: { opens: boolean; rewords: boolean }): string => (!e.opens ? "rules" : e.rewords ? "" : "access");
  /** The turn grants a call let through spent, by its input, until the call ends: a call refused before it goes out hands them back. */
  const spentBy = new WeakMap<object, string[]>();
  /** deletes that came after many in their job: the question is about the rest of it (modules/gate/handlers/many.ts) */
  const restOf = new WeakMap<object, { person: string; threadId: string }>();
  /** What an agent filled in for a step goes by the agent's own rule: in Never ask as its own send would, else it waits. The author's standing yes was for the step, not for what the agent put in it. */
  const chosenGoes = async (cap: CapabilityDef, act: string, targets: string[], input: unknown, by: ChosenBy, as: string): Promise<boolean> => {
    const { person, threadId } = by;
    if (!person || !threadId || d.mode?.(threadId, person) !== "never") return false;
    // a chat post waits for nobody when the agent makes it itself. Only as the person it works for: in somebody else's automation its words would go out under that person's name
    if (cap.name === "automations.step_ask") return as === person;
    if (act !== "send" || !NEVER_ASK_SENDS.has(cap.name)) return false;
    const g = (await d.call("gate.grants.take", { act, targets, never: { person, threads: threads(threadId) } })) as {
      granted?: unknown;
      spent?: unknown;
    } | null;
    if (g?.granted !== true) return false;
    if (Array.isArray(g.spent) && g.spent.length > 0 && input !== null && typeof input === "object")
      spentBy.set(input, g.spent as string[]);
    return true;
  };
  const readsOutside = (cap: CapabilityDef): boolean => bringsOutside(cap.name, cap.effects);
  /** The name on the mark. What a command fetched from another machine is somebody else's words, not only what a command printed (check-hook.ts NOT_COMMANDS). */
  const marksAs = (cap: CapabilityDef, input: unknown): string | null =>
    fetches(typedIn(cap.name, input)) ? `fetched.${cap.name}` : readsOutside(cap) && !onlyOwnFiles(cap.name, input) ? cap.name : null;
  /** inputs whose Gate `when` held (the Gate applied to them); see GateHook.whenApplied */
  const applied = new WeakSet<object>();
  return {
    matter: createMatterHook(d),
    async giveBack(input) {
      const ids = input !== null && typeof input === "object" ? spentBy.get(input) : undefined;
      if (!ids) return;
      spentBy.delete(input as object);
      await d.call("gate.grants.give_back", { ids });
    },
    mode: (thread, person) => d.mode?.(thread, person),
    // Giving someone access waits for a person's yes in any chat that holds a stranger's words. Keeping words for later turns (a standing Automation, agent, Routine, hook or skill) waits only in a
    // thread an Automation's outside-started Run marked. A person's own press, and every chat without such words, are as before (lib/automation-content.ts).
    async fromAutomationContent(cap, seed, input) {
      // a step an agent filled in or wrote, and no person has said yes to, asks what the same call of that agent in that chat would ask: a detour through an Automation is no way around the question
      for (const by of [seed.step?.chosen, seed.step?.wrote]) {
        if (by?.agentId === undefined) continue;
        const asAgent: CtxSeed = {
          ...seed,
          principal: { kind: "agent", id: by.agentId },
          actingFor: by.person,
          thread: by.threadId,
          setupGrant: undefined,
          step: undefined,
        };
        if (await this.fromAutomationContent!(cap, asAgent, input)) return true;
      }
      if (seed.principal.kind !== "agent") return false;
      // does this call give access? A condition that is not there counts as yes.
      const gives = async (): Promise<boolean> => {
        if (GIVES_ACCESS_SET.has(cap.name)) return true;
        const when = GIVES_ACCESS_WHEN[cap.name];
        if (when === undefined) return false;
        return eitherWay(d, cap, input, async (i) => (await d.evaluators?.[when]?.(i, seed)) ?? true);
      };
      // no chat (an app from outside): what it has read cannot be known, so it counts as marked. The setup grant is a yes the person gave ahead of time (owner ruling 3 Nov).
      if (seed.thread === undefined) return seed.setupGrant !== true && (await gives());
      if (d.holdsOutside?.(threads(seed.thread)) === true && (await gives())) return true;
      // a page written from outside words keeps their mark, and so do its files: opening it, them or the folder up waits also from a chat that never read them
      const pages = [...idsIn(input)].filter((i) => /^(sit|fld|fil)_/.test(i));
      if (pages.length > 0 && d.madeOutside?.(pages) === true && (await gives())) return true;
      if (!HELD_FROM_AUTOMATION_SET.has(cap.name)) return false;
      return ((await d.automationMarked?.(threads(seed.thread))) ?? null) !== null;
    },
    async allowed(cap, input, seed) {
      const a = always(cap, seed, input, cap.gate?.when === UPDATE_ASKS ? editScope(await editAsks(cap, input, seed)) : undefined);
      if (!a) return false;
      const g = (await d.call("gate.grants.take", {
        act: cap.gate?.act && cap.gate.act !== "none" ? cap.gate.act : "approve",
        targets: targetsOf(input),
        always: a,
      })) as { granted?: unknown } | null;
      return g?.granted === true;
    },
    // The mark goes down before the words come in, and a failure stops the read: words that are in a chat with no mark could send or spend.
    async beforeOutside(cap, input, seed) {
      if (!seed.thread || seed.principal.kind !== "agent") return;
      const source = marksWhatItFinds(cap.name) ? null : marksAs(cap, input);
      if (source !== null) await d.call("gate.taint.mark", { threads: threads(seed.thread), source });
    },
    // the other half for a search: marked when it found something, at any depth. It throws when it cannot, and then the answer is not given
    async afterOutside(cap, input, output, seed) {
      if (!seed.thread || seed.principal.kind !== "agent" || !marksWhatItFinds(cap.name) || searchCameUpEmpty(cap.name, output)) return;
      const source = marksAs(cap, input);
      if (source !== null) await d.call("gate.taint.mark", { threads: threads(seed.thread), source });
    },
    async seen(cap, input, output, seed, startedAt) {
      // a person bound a Vault key to a connector and it succeeded: the connector's hosts are approved for that key, by them (the condition checks they may use it)
      if (
        (cap.name === "connections.create" || cap.name === "connections.set_secret") &&
        seed.principal.kind === "person" &&
        !seed.step
      )
        await d.evaluators?.["automations.after_person_bind"]?.(input, seed);
      // a person finished an OAuth sign-in: the tokens the app's own token address gave are bound to that connector, so its hosts are approved for them, by that person
      const done = (output as { connectionId?: unknown } | null)?.connectionId;
      if (
        cap.name === "connections.complete_auth" &&
        seed.principal.kind === "person" &&
        !seed.step &&
        typeof done === "string"
      )
        await d.evaluators?.["automations.after_person_bind"]?.({ connectionId: done, bound: true }, seed);
      // an agent's call that waited for a person and ran on their yes: the host it sent the key to is approved for that item from now on, by that person, so the next call flows
      if (KEY_HOST_CAPS.has(cap.name) && seed.approval !== undefined && seed.principal.kind !== "person")
        await d.evaluators?.["vault.after_approved_key_use"]?.(input, seed);
      if (!seed.thread || seed.principal.kind !== "agent") return;
      // the mark follows the work: a task, a helper, a crew job or a chat the agent starts from a thread an Automation's outside-started Run marked carries the same mark, so the work it
      // does there is held as the Run's own is (lead 12 Nov)
      // only a call that makes a thread, and only the threads it made in this call (a read that names threads never marks them: pass 4b)
      const made = CARRIES_MARK.has(cap.name)
        ? threadsIn(output).filter((t) => t !== seed.thread && d.madeSince?.(t, startedAt ?? 0) === true)
        : [];
      if (made.length > 0) {
        const mark = (await d.automationMarked?.(threads(seed.thread))) ?? null;
        if (mark !== null) await d.call("gate.taint.mark", { threads: made, source: mark });
      }
      const source = marksAs(cap, input);
      if (source === null || searchCameUpEmpty(cap.name, output)) return;
      const text =
        typeof (output as { text?: unknown } | null)?.text === "string" ? (output as { text: string }).text : "";
      const listed = (output as { links?: { url?: unknown }[] } | null)?.links;
      const links = [
        ...(Array.isArray(listed) ? listed.flatMap((l) => (typeof l?.url === "string" ? [l.url] : [])) : []),
        ...linksIn(text),
      ].slice(0, 200);
      await d.call("gate.taint.mark", { threads: threads(seed.thread), source, links });
    },
    refuses: hideRefusal((seed) => heldCaller(seed) && seed.setupGrant !== true, d.asPerson),
    whenApplied: (input) => typeof input === "object" && input !== null && applied.has(input),
    // what the install card of an approved Kit lists (b3 P-3): the steps that match it were said yes to by the person who pressed yes
    // The card is taken when the hold is made (park) and kept by the held call's hash; at the run it counts only if the Kit's sheet is still the one the person saw. After a restart nothing is kept, so the steps ask again.
    async cardOf(cap, input, seed) {
      if (cap.gate?.when !== "kits.brings_code(input)" || seed.approval === undefined) return undefined;
      const hash = claimsOf(d, seed.approval)?.hash;
      const snap = typeof hash === "string" ? cardAtAsk.get(hash) : undefined;
      if (!snap) return undefined;
      const now = await sheetOf(cap, input);
      return now !== null && now.sheetHash === snap.sheetHash ? snap.keys : undefined;
    },
    async keepYes(cap, input, seed) {
      if (!d.stands) return undefined;
      const { mark, unread } = await d.stands(seed, cap.name, input);
      // what cannot be read cannot be compared later, so no yes is kept and it is asked again
      if (unread) return undefined;
      return JSON.stringify({ hash: payloadHash(cap, input, seed), mark });
    },
    async yesStands(cap, input, seed) {
      if (!d.stands || seed.laterYes === undefined) return false;
      const kept = JSON.parse(seed.laterYes) as { hash?: unknown; mark?: unknown };
      if (kept.hash !== payloadHash(cap, input, seed)) return false;
      const now = await d.stands(seed, cap.name, input);
      return !now.unread && kept.mark === now.mark;
    },
    async said(cap, input, seed) {
      const act = cap.gate?.act;
      const person = seed.actingFor;
      if (act !== "send" || !person?.startsWith("usr_") || !seed.thread || seed.step) return false;
      const targets = targetsOf(input);
      if (targets.length === 0) return false;
      const g = (await d.call("gate.grants.take", { act, targets, peek: true, turn: { person, threads: threads(seed.thread) } })) as { granted?: unknown } | null;
      return g?.granted === true;
    },
    async givesAccess(cap, input, seed) {
      const by = { ...seed, thread: seed.thread, step: seed.step, setupGrant: undefined };
      return eitherWay(d, cap, input, (i) => appliesWhen(conditions, cap.gate?.when, i, by));
    },
    async applies(cap, input, seed) {
      const declared = cap.gate?.act;
      if (!declared || declared === "none") return null;
      // a step that gives access and that an agent wrote or filled in asks what that agent would be asked in its own chat: it does not pass on the name of the Automation's owner
      if (seed.step && accessGate(cap))
        for (const who of [seed.step.wrote, seed.step.chosen]) {
          if (who?.agentId === undefined) continue;
          const asAgent: CtxSeed = {
            ...seed,
            principal: { kind: "agent", id: who.agentId },
            actingFor: who.person,
            thread: who.threadId,
            chatMode: who.threadId && who.person ? d.mode?.(who.threadId, who.person) : undefined,
            callerModule: undefined,
            setupGrant: undefined,
            step: undefined,
          };
          const held = await this.applies(cap, input, asAgent);
          if (held) return held;
        }
      // A step of an automation is the automation's act, not a person's, even when the Run runs as its owner: a condition that lets a person's own act through does not let a step through, and an outward
      // act needs a grant. Only a person's press makes one, so an automation an agent made or edited stops here (chat design, hole 1).
      const asked = seed.step ? { principal: { kind: "service" as const, id: seed.step.automationId } } : seed;
      // a routine that cannot be saved is said at once, not after a person has approved it
      const refusal = REFUSED_FIRST[cap.name];
      if (refusal !== undefined)
        await d.evaluators?.[refusal]?.(input, { principal: asked.principal, actingFor: seed.actingFor, preAuth: seed.preAuth, setupGrant: seed.setupGrant, callerModule: seed.callerModule, trace: seed.trace, now: d.now() } as never);
      const by = { ...asked, thread: seed.thread, step: seed.step, setupGrant: seed.setupGrant, preAuth: seed.preAuth };
      const held = await eitherWay(d, cap, input, (i) => appliesWhen(conditions, cap.gate?.when, i, by));
      if (held && typeof input === "object" && input !== null) applied.add(input);
      // A capability that can go out without saying so (a terminal command) names what this call does. A person's own command is their own act.
      const said = held ? null : (d.outward?.(cap.name, input) ?? null);
      if (!held && (said === null || (seed.principal.kind === "person" && !seed.step))) return null;
      const act = said?.act ?? declared;
      // a private task put into a project: the one act of giving access a person's own message can ask for, by the names of both (lib/filing-asked.ts)
      const edit = held && cap.gate?.when === UPDATE_ASKS ? await editAsks(cap, input, asked) : undefined;
      const files = held && (cap.gate?.when === FILES_PRIVATE || (edit?.opens === true && !edit.rewords));
      // the logins of a letter, as the letter says them: what the agent worked out itself (login) always takes a press
      const letter = held && cap.name === "vault.letter_logins.save" && (input as { login?: unknown } | null)?.login === undefined;
      const form = letter ? (input as { form?: unknown }).form : undefined;
      const targets = letter ? [typeof form === "string" ? LETTER_FORM + form : LETTER_LOGINS] : files ? filingTargets(input, d.tasksOpened?.(input) ?? []) : (said?.targets ?? targetsOf(input));
      if (asksEveryTime(cap) || agentPublishes(cap, seed)) return { act };
      if (seed.step && OUTWARD_ACTS.has(act)) {
        if (seed.step.ask === true) return { act };
        // a chat step holds no standing yes: it comes here only when it is set to ask (above) or an agent filled it in, and then the agent's own rule decides (chosenGoes)
        if (cap.name !== "automations.step_ask" || !seed.step.chosen) {
          const unknown = seed.step.filled === true || unknownFields(input, cap.name).length > 0;
          const g = (await d.call("gate.grants.take", { act, targets, step: stepForGate(seed.step), ...(unknown ? { unknown } : {}) })) as { granted?: unknown } | null;
          if (g?.granted !== true) return { act };
        }
      }
      const pressed = seed.step !== undefined && OUTWARD_ACTS.has(act);
      // a deploy a push asked for runs as the person who last deployed (their access, their Vault keys), but it is not their act: the Gate judges it as anything else that is not a person
      const r = (await d.call("gate.effective_rule", {
        principal: {
          kind:
            seed.origin === "sites-push" && held && seed.principal.kind === "person" ? "service" : seed.principal.kind,
          id: seed.principal.id,
        },
        act,
        ...(seed.gateMode === "admin_only" ? { adminOnly: true } : {}),
      })) as { hold?: unknown; adminRule?: unknown } | null;
      // the rule of two (kernel law 6): a rule that lets an agent send, spend or open access does not count in a chat that read outside words; there it takes a person, or a yes that names the target
      const outside =
        r?.hold !== true && !pressed && seed.thread && actorLike(seed.principal) && heldAfterOutside(act)
          ? { threads: threads(seed.thread) }
          : undefined;
      if (r?.hold !== true && !outside) {
        // the address an agent wrote into a step is that agent's, whoever the Run acts as: the condition looked at who chose it, so its yes is the answer
        if (held && seed.step?.wrote && cap.gate?.when === "records.changes_address(input)") return { act };
        return seed.step?.chosen && !(await chosenGoes(cap, act, targets, input, seed.step.chosen, seed.principal.id)) ? { act } : null;
      }
      // Auto, and the person's own message this turn asked for this act and target: the default hold lifts, once. A rule somebody wrote still holds. Money stays a Need in every mode (chat design, hole 3).
      if (outside || r?.adminRule !== true) {
        const turn =
          (seed.chatMode === "auto" || seed.chatMode === "never") &&
          act !== "pay" &&
          (OUTWARD_ACTS.has(act) || files || letter) &&
          seed.actingFor?.startsWith("usr_") &&
          seed.thread
            ? { person: seed.actingFor, threads: threads(seed.thread) }
            : undefined;
        // Never ask: the person's own click covers the sends on one closed list, as long as no outside words reached the chat (the Gate module looks)
        const never =
          turn && seed.chatMode === "never" && !seed.step && act === "send" && NEVER_ASK_SENDS.has(cap.name)
            ? turn
            : undefined;
        const rule = always(cap, seed, input, edit && editScope(edit));
        if (turn || rule || outside) {
          const g = (await d.call("gate.grants.take", {
            act,
            targets,
            ...(turn ? { turn } : {}),
            ...(never ? { never } : {}),
            ...(rule ? { always: rule } : {}),
            ...(outside ? { outside } : {}),
          })) as { granted?: unknown; spent?: unknown } | null;
          if (g?.granted === true) {
            if (Array.isArray(g.spent) && g.spent.length > 0 && input !== null && typeof input === "object")
              spentBy.set(input, g.spent as string[]);
            return null;
          }
        }
      }
      // Auto and Never ask: the closed list of what stays in the Space and can be put back, and Vyre's own follow-up steps. Never past a rule somebody wrote, never once outside words reached the chat, but for one step that only hides a new table, and for the steps of a helper or a project the person said yes to.
      if (r !== null && r.adminRule !== true && seed.thread && (await freeInAuto(cap.name, input, seed, d.asPerson))) {
        const clean = onlyHides(cap.name, seed) || yesCoversStep(cap.name, seed)
          ? { granted: true }
          : ((await d.call("gate.grants.take", { act, targets, outside: { threads: threads(seed.thread) } })) as {
              granted?: unknown;
            } | null);
        const bin = clean?.granted === true && seed.chatMode === "auto" ? binOf(cap.name, input, seed, threads) : null;
        if (bin !== null) {
          const b = (await d.call("gate.grants.take", { act, targets, bin })) as {
            granted?: unknown;
            spent?: unknown;
          } | null;
          const by = typeof input === "object" && input !== null ? input : {};
          if (b?.granted !== true) {
            restOf.set(by, { person: bin.person, threadId: bin.threadId });
            return { act };
          }
          if (Array.isArray(b.spent)) spentBy.set(by, b.spent as string[]);
        }
        if (clean?.granted === true) {
          // it settles nothing further down: a step this one makes is on the list itself, or asks
          if (typeof input === "object" && input !== null) applied.delete(input);
          return null;
        }
      }
      // Auto and Never ask: a few steps that only add to the person's own files go when a small model reads them as what the person just asked for. Never past a rule somebody wrote, never once outside words reached the chat.
      const step = d.judge && r !== null && r.adminRule !== true ? await judgeable(cap.name, input, seed, d.asPerson) : null;
      if (step) {
        const clean = (await d.call("gate.grants.take", { act, targets, outside: { threads: threads(step.threadId) } })) as {
          granted?: unknown;
        } | null;
        if (clean?.granted === true && (await d.judge!(step, seed.actingFor!))) {
          if (typeof input === "object" && input !== null) applied.delete(input);
          return null;
        }
      }
      return { act };
    },
    async othersDecide(act, agent, person) {
      const r = (await d.call("gate.effective_rule", { principal: { kind: agent.kind, id: agent.id }, act })) as {
        hold?: unknown;
        approvers?: unknown;
      } | null;
      if (r?.hold !== true || typeof r.approvers !== "string" || r.approvers === "asker") return null;
      const role = r.approvers === "owner" ? "rol_owner" : `rol_${r.approvers.slice("role:".length)}`;
      if (d.holdsRole?.(person, role) === true) return null;
      return role === "rol_owner" ? "The owner" : role === "rol_admin" ? "An admin" : "Somebody else";
    },
    async left({ cap, input, seed, act }) {
      if (seed.principal.kind !== "agent" || !seed.actingFor?.startsWith("usr_") || !seed.thread) return;
      await d.call("gate.left.add", {
        what: "refused",
        person: seed.actingFor,
        agentId: seed.principal.id,
        threads: threads(seed.thread),
        capName: cap.name,
        act,
        input: input ?? null,
      });
    },
    async notLeft(cap, input, seed) {
      if (seed.principal.kind !== "agent" || !seed.actingFor || !seed.thread || cap.effects === "read") return;
      if (d.hasLeft?.(seed.actingFor, cap.name) !== true) return;
      await d.call("gate.left.done", { person: seed.actingFor, threads: threads(seed.thread), capName: cap.name, input: input ?? null });
    },
    async park(a) {
      // Ask the person (docs/ask-the-person.md): the hold is the person's own call, bound to them and this input, and names the agent that asked. gate.release then runs it as the person, never as the agent.
      const person = a.runAs === "person" && a.seed.actingFor?.startsWith("usr_") ? a.seed.actingFor : undefined;
      if (a.runAs === "person" && !person)
        throw fail("internal.unexpected", a.traceId, {
          message: "Something went wrong on our side.",
          details: { cap: a.cap.name, why: "ask without a person" },
        });
      const runner: Pick<CtxSeed, "principal" | "actingFor"> = person
        ? { principal: { kind: "person", id: person } }
        : a.seed;
      // what the card is made over: the input as asked, with the commit a deploy that named none will build
      // a call that cannot be pinned when it must be refuses here (the pin throws): it is never parked unpinned
      const parked = (await d.pin?.(a.cap.name, a.input, a.seed, runner.principal.kind)) ?? a.input;
      const input: Record<string, unknown> = {
        capName: a.cap.name,
        capVersion: a.cap.v,
        input: parked,
        payloadHash: payloadHash(a.cap, parked, runner),
        act: a.act,
        principal: { kind: runner.principal.kind, id: runner.principal.id },
        decisionId: a.decisionId,
        idempotencyKey: a.decisionId,
      };
      // the files the Gate read when it made this hold are what a yes approves: kept by the held call's hash for the resumed call
      const heldSite = (a.input as { siteId?: unknown } | null)?.siteId;
      const readFp = typeof heldSite === "string" ? peekGateFp(a.seed.trace, heldSite) : null;
      const card = await sheetOf(a.cap, parked);
      if (card !== null) {
        if (cardAtAsk.size >= 500) cardAtAsk.delete(cardAtAsk.keys().next().value as string);
        cardAtAsk.set(input["payloadHash"] as string, card);
      }
      if (readFp) holdGateFp(input["payloadHash"] as string, readFp);
      // what happens, in the capability's own words: its summary up to the first ";" (the rest is for developers)
      if (person)
        input["ask"] = {
          by: { kind: a.seed.principal.kind, id: a.seed.principal.id },
          what: `${a.seed.closedWords === true ? "This may repeat something private. " : ""}${a.seed.askWhat ?? (a.cap.summary.split(";")[0]!.trim() || a.cap.name)}`,
          ...(a.named ? { named: true } : {}),
        };
      else if (a.seed.actingFor) input["actingFor"] = a.seed.actingFor;
      if (a.seed.origin === "sites-push") input["origin"] = a.seed.origin;
      if (a.seed.carriesClosed === true || a.seed.closedWords === true) input["closedWords"] = true;
      if (a.seed.closedFacts?.length) input["closedFacts"] = a.seed.closedFacts.slice(0, 5).map((x) => (x.length > 200 ? `${x.slice(0, 199)}\u2026` : x));
      // it carried a yes and is held all the same: what was read has changed, and the new card says so
      if (a.seed.laterYes !== undefined) input["changed"] = true;
      if (a.seed.cardNote) input["note"] = a.seed.cardNote;
      if (a.seed.run) input["runId"] = a.seed.run;
      if (a.seed.thread) input["threadId"] = a.seed.thread;
      const page = await pageCard(d, a.cap.name, parked, a.seed);
      if (page) input["page"] = page;
      const opens = OPENS_BY_MOVING.has(a.cap.name) ? await opensCard(d, a.cap.name, parked, a.seed) : null;
      if (opens) input["opens"] = opens;
      const rest = typeof a.input === "object" && a.input !== null ? restOf.get(a.input) : undefined;
      if (rest) input["rest"] = rest;
      if (a.seed.step) input["step"] = stepForGate(a.seed.step);
      // the park runs in the held call's trace, so gate.requested sits in the asker's event chain
      const r = (await d.call("gate.park", input, { traceId: a.traceId, spanId: "0".repeat(16) })) as {
        taskId?: unknown;
        runId?: unknown;
      } | null;
      if (typeof r?.taskId !== "string")
        throw fail("internal.unavailable", a.traceId, {
          message: "Approvals are not available right now.",
          details: { cap: a.cap.name },
        });
      return typeof r.runId === "string" ? { taskId: r.taskId, runId: r.runId } : { taskId: r.taskId };
    },
    async resume(a) {
      const claims = claimsOf(d, a.token);
      if (!claims || typeof claims.hold !== "string") return null;
      const row = d.hold(claims.hold);
      if (
        !row ||
        row.state !== "held" ||
        row.principalId !== a.onBehalfOf ||
        !["person", "agent", "actor", "service"].includes(row.principalKind)
      )
        return null;
      const principal = { kind: row.principalKind as "person" | "agent" | "actor" | "service", id: row.principalId };
      // the stored call must still be the one that was approved: caller, actingFor and input all feed the hash the Gate stored at park
      if (payloadHash(a.cap, a.input, { principal, actingFor: row.actingFor }) !== row.payloadHash) return null;
      return { principal, actingFor: row.actingFor, run: row.run, thread: row.thread, askedBy: row.askedBy, once: row.once, ...(row.closedWords ? { closedWords: true } : {}) };
    },
    answered(taskId) {
      const state = d.holdState?.(taskId);
      return state === undefined || state === "held" ? undefined : state === "approved" ? "approved" : "closed";
    },
    verify(token, a) {
      const claims = claimsOf(d, token);
      const ok =
        claims !== null &&
        claims.v === 1 &&
        typeof claims.exp === "number" &&
        claims.exp >= d.now() &&
        claims.hash === payloadHash(a.cap, a.input, a.seed);
      // the resumed call builds only the files that were read when the hold was made: a yes approves exactly those
      const site = (a.input as { siteId?: unknown } | null)?.siteId;
      const held = ok && typeof claims?.hash === "string" && typeof site === "string" ? heldGateFp(claims.hash) : null;
      if (held && typeof site === "string") noteGateFp(a.seed.trace, site, held);
      if (ok && typeof site === "string") noteApproved(a.seed.trace, site);
      return ok;
    },
  };
}

/** The Gate's module conditions for the live modules that export one: `git.is_protected` over the git module's `isProtectedCall`, `terminal.is_danger` over the terminal module's `isDangerCall`. Called as the Space itself. */
/** What a terminal command sends out, from the terminal module's reading of its words. */
export function moduleOutward(
  exports: ReadonlyMap<string, Record<string, unknown>>,
): NonNullable<GateHookDeps["outward"]> {
  const read = exports.get("terminal")?.["outwardOf"];
  return (cap, input) => {
    if (!COMMAND_CAPS.has(cap) || typeof read !== "function") return null;
    const { command, env } = (input ?? {}) as { command?: unknown; env?: unknown };
    return typeof command === "string"
      ? (read as (c: string, env?: unknown) => { act: string; targets: string[] } | null)(command, env)
      : null;
  };
}

/** The gate module's reading of what a call points at (modules/gate/stands.ts), read as the one who asked; what they cannot open, as `call` reads. */
export function moduleStands(exports: ReadonlyMap<string, Record<string, unknown>>, readAs: ReadAs, call: GateHookDeps["call"], ports: Pick<Ctx, "wordsAlong" | "moveLook"> = {}): GateHookDeps["stands"] {
  const read = exports.get("gate")?.["standsFor"];
  if (typeof read !== "function") return undefined;
  const look = read as (ctx: { call: typeof call; readAs: ReadAs } & typeof ports, cap: string, input: unknown, who: Asker) => Promise<{ mark: string; unread: boolean }>;
  return (who, cap, input) => look({ call, readAs, ...ports }, cap, input, { principal: who.principal, actingFor: who.actingFor });
}

/**
 * Is `host` exactly the host of the item's own saved address (url, website, site, uri)? The Vault's matcher also answers for subdomains of the saved host, and a saved address on a shared host
 * (a hosting platform's domain) would then approve every other tenant's subdomain, so a match counts only when the parent of `host` does not match too. Other hosts a person allows by name.
 */
export async function ownAddress(
  callAs: (cap: string, input: unknown, person: string) => Promise<unknown>,
  person: string,
  itemId: string,
  host: string,
): Promise<boolean> {
  const hits = async (h: string): Promise<boolean> => {
    try {
      const m = (await callAs("vault.items.match", { url: `https://${h}/` }, person)) as {
        items?: { item?: { id?: unknown } }[];
      } | null;
      return (m?.items ?? []).some((x) => x.item?.id === itemId);
    } catch {
      return false;
    }
  };
  if (!(await hits(host))) return false;
  const dot = host.indexOf(".");
  const parent = dot > 0 && !host.startsWith("[") ? host.slice(dot + 1) : "";
  return parent === "" || !parent.includes(".") || !(await hits(parent));
}

/** What is refused at once when it could not run after a yes: the capability and the check that says so. */
const REFUSED_FIRST: Readonly<Record<string, string>> = {
  "agents.routine.save": "agents.routine_refusal",
  "agents.routine.delegate": "agents.hand_over_refusal",
  "schema.apply": "schema.table_refusal",
};

export function moduleWhens(
  exports: ReadonlyMap<string, Record<string, unknown>>,
  db: () => ScopedDb | null,
  call: (cap: string, input: unknown) => Promise<unknown>,
  /** A read as one person (what they may see), for a condition that depends on it. */
  callAs?: (cap: string, input: unknown, person: string) => Promise<unknown>,
  /** A connection's bound Vault handles (the connectors table): an OAuth sign-in a person finished binds the token items it stored. */
  handlesOf?: (connectionId: string) => { connector: string; handles: string[] } | null,
  /** A chat and the chats above it, for a condition that asks whether outside words were read there. */
  upFrom?: (thread: string) => string[],
  /** Does this call open a private task to somebody (gateway/task-opens.ts)? */
  opensTask?: (input: unknown) => boolean,
  /** What the caller may do with an agent, by the kernel's own answer. */
  mayWithAgent?: MayWithAgent,
  /** Who may open what, for what an agent saves into a folder. */
  saveReach?: MoveReach & {
    /** The fields of a record, also of a deleted one; null when there is no such record. */
    deleted(type: string, id: string): Promise<Readonly<Record<string, unknown>> | null>;
  },
  /** May this agent use this key because the person it acts for named it to it in this chat? The kernel's own answer (Req.named). */
  namedToIt?: (seed: Pick<CtxSeed, "principal" | "actingFor" | "thread">, itemId: string) => boolean,
): NonNullable<GateHookDeps["evaluators"]> {
  const out: NonNullable<GateHookDeps["evaluators"]> = {};
  // How the Space sends email is set by one setting (mail.provider). An agent changing it, or putting it back to its default, waits for a person; every other setting, and a person's own change, goes straight through.
  // Testing the Space's own mail server with nothing typed is open to everyone. Typing a host, port, username, security or password handle sends a sign-in to a place the person names: for an agent that waits for a person.
  out["mail.smtp_override"] = (input, seed) =>
    seed.principal.kind !== "person" &&
    ["host", "port", "security", "username", "passwordHandle"].some(
      (k) => (input as Record<string, unknown> | null)?.[k] !== undefined,
    );
  // Pausing, resuming or marking a mailbox's sync stops incoming mail: held for an agent, an Automation (its step runs as a service named for the automation) and any other actor, and let through for the syncs' own
  // service principals. A list, not "service": the sync's id is not an automation's.
  out["mail.non_sync_actor"] = (_input, seed) => heldCaller(seed);
  // an invitation, a role, a grant or another way in made by an agent, an outside actor, an Automation step or a service a tenant can make (svc_form_*, svc_site_*, svc_<32 hex>) is held; the host's own
  // services (svc_host, svc_engine, svc_sync: the seed and the join flow among them) are not. The setup grant ("Act for me, including setup", owner ruling 3 Nov) names these, so an outside agent under it is not held.
  // Starting a helper (engine.crew.start) makes a teammate for that one job, holding what the asker holds: the ask to start it is the whole of it, so it is not held a second time. The host sets callerCap and callerModule
  // on a nested call only, and the module id is not the caller to choose.
  // In a project the teammate is made through projects.teammates.create, which is held by this same rule: reaching its own call to agents.create means it has already passed it.
  const forHelper = (seed: object): boolean => {
    const { callerCap, callerModule } = seed as { callerCap?: string; callerModule?: string };
    return (callerCap === "engine.crew.start" && callerModule === "engine") || (callerCap === "projects.teammates.create" && callerModule === "projects");
  };
  out["gate.by_actor"] = (_input, seed) => heldCaller(seed) && seed.setupGrant !== true && !forHelper(seed);
  // the yes to start a paused goal again reaches what that start does itself; the host sets all three, on a nested call only
  const restartYes = (seed: object): string | undefined => {
    const { callerCap, callerModule, approvedBy } = seed as { callerCap?: string; callerModule?: string; approvedBy?: string };
    return callerCap === "goals.resume" && callerModule === "goals" ? approvedBy : undefined;
  };
  out["gate.goal_gives"] = (input, seed) => heldCaller(seed) && seed.setupGrant !== true && goalGives(db(), input, restartYes(seed));
  out["gate.goal_restarts"] = async (input, seed) =>
    heldCaller(seed) && seed.setupGrant !== true && (restartGives(db(), input, seed.actingFor) || (await out["gate.after_outside"]!(input, seed)));
  Object.assign(out, authorityWhens(call, (seed) => heldCaller(seed) && seed.setupGrant !== true, upFrom, callAs, opensTask, mayWithAgent, (folderId) => {
    const at = db();
    if (!at) throw new Error("The pages on this folder could not be read.");
    return alsoShown(at, folderId);
  }, saveReach && ((from, toFolder, asker, moved) => pagesWiden(saveReach, from, toFolder, asker) || newReaders(saveReach, from, { type: "folder", id: toFolder }, asker).length > 0 || (moved && newChangers(saveReach, from, { type: "folder", id: toFolder }, asker).length > 0)), saveReach && {
    inside: (id) => {
      const at = db();
      if (!at) throw new Error("What is in the Trash could not be read.");
      return withInside(at, [id]).flatMap((x) => (x.startsWith("fld_") ? [{ type: "folder", id: x }] : x.startsWith("fil_") ? [{ type: "file", id: x }] : []));
    },
    shows: (things, folder, asker) => backShows(saveReach, things, folder, asker),
    // The folder the server will bring back (projects/handlers/folders.ts folderOfRecord): the project row's own, whatever the record's folder field was changed to; the field only when there is no row.
    folderOf: async (type, recordId) => {
      const at = db();
      if (!at) throw new Error("The deleted record could not be read.");
      const has = at.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'projects_project'").length > 0;
      const own = has ? (at.all(`SELECT "folderId" FROM projects_project WHERE "recordId" = ?`, recordId)[0] as { folderId?: string } | undefined)?.folderId : undefined;
      if (own) return own;
      const fields = await saveReach.deleted(type, recordId);
      if (!fields) throw new Error("The deleted record could not be read.");
      return typeof fields.folder === "string" && fields.folder.startsWith("fld_") ? fields.folder : undefined;
    },
  }));
  // A slide shows the moment it is added or changed, so while a TV is on an agent's slide waits for a person too. A list of TVs that cannot be read counts as one being on.
  out["gate.tv_slide_shown"] = async (input, seed) => {
    if (!heldCaller(seed) || seed.setupGrant === true) return false;
    if (await out["gate.after_outside"]!(input, seed)) return true;
    const at = db();
    if (!at) return true;
    if (at.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tv_screen'").length === 0) return false;
    return at.all("SELECT 1 FROM tv_screen WHERE paired_by IS NOT NULL LIMIT 1").length > 0;
  };
  // A person's own draft of the Dashboard is their work: an agent asks before it writes over it or drops it. What cannot be read counts as theirs.
  out["gate.persons_draft"] = async (_input, seed) => {
    if (!heldCaller(seed) || seed.setupGrant === true || seed.actingFor === undefined) return false;
    const at = db();
    if (!at) return true;
    const has = (table: string): boolean => at.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;
    if (!has("dashboard_draft")) return false;
    const agents = has("dashboard_agent_draft") ? " AND NOT EXISTS (SELECT 1 FROM dashboard_agent_draft a WHERE a.person = d.person AND a.at = d.at)" : "";
    return at.all(`SELECT 1 FROM dashboard_draft d WHERE d.person = ?${agents} LIMIT 1`, seed.actingFor).length > 0;
  };
  const saves = saveWidens((seed) => heldCaller(seed) && seed.setupGrant !== true, saveReach && {
    ...saveReach,
    mailboxesOf: (messageId) => {
      const row = db()?.all(`SELECT "mailboxId", "inboxIds" FROM mail_message WHERE id = ?`, messageId)[0] as { mailboxId?: string; inboxIds?: string | null } | undefined;
      const all = row && (JSON.parse(row.inboxIds || "[]") as string[]);
      return all && (all.length > 0 ? all : [String(row.mailboxId)]);
    },
    printed: async (ask, people) => {
      const as = (person: string | undefined) => (cap: string, input: unknown): Promise<unknown> => (person !== undefined && callAs ? callAs(cap, input, person) : call(cap, input));
      // the type is looked up once, so each reader's preview is one read of the record and not one for every type there is
      const values = (ask.values ?? {}) as Record<string, unknown>;
      const recordType = values.recordType ?? (typeof ask.recordId === "string" ? await recordTypeOf(as(people[0]), ask.recordId) : undefined);
      const input = recordType === undefined ? ask : { ...ask, values: { ...values, recordType } };
      return Promise.all(people.map(async (p) => ((await as(p)("documents.preview_fill", input)) as { printed?: string } | null)?.printed));
    },
  });
  out["files.save_widens"] = saves;
  // A file off the person's computer may be a key: once the chat has read a stranger's words it waits, as a command does, and so does one put there (manifests/terminal.ts).
  out["terminal.file_in_asks"] = async (input, seed) => (await out["gate.after_outside"]!(input, seed)) || saves(input, seed);
  out["documents.make_widens"] = makeWidens(saves, callAs);
  // Showing a connect card only asks. For an app on Vyre's own list the address is Vyre's, so nothing waits. Any other app carries an address somebody chose, maybe an agent after reading a bad page: that asks first.
  // In Auto the question is answered by the rule in auto-free.ts when a person published the live version; the card then says who added it and where the key goes.
  // An app that is not found draws no card, and one already working for the person asks nothing again (looked up as that person: their own connection is theirs alone). A read that fails holds.
  out["connect.own_address"] = async (input, seed) => {
    if (!heldCaller(seed) || seed.setupGrant === true) return false;
    try {
      const service = String((input as { service?: unknown } | null)?.service ?? "");
      const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
      const got = (await (asker && callAs ? callAs("connectors.for_service", { service }, asker) : call("connectors.for_service", { service }))) as {
        found?: boolean;
        connector?: { builtin?: boolean };
        connection?: { state?: string };
      };
      return got.found === true && got.connector?.builtin !== true && got.connection?.state !== "active";
    } catch {
      return true;
    }
  };
  // a Vault key handed to someone is a way in to whatever it opens: held for an agent, outside actor, Automation step or tenant service; the card names the key and who gets it (lib/hold-words.ts).
  // Every other share is access.share, judged by share-asks.ts
  out["access.share_gives"] = shareAsks(call, (seed) => heldCaller(seed) && (seed as { setupGrant?: boolean }).setupGrant !== true, callAs, upFrom);
  out["gate.vault_share_by_actor"] = (input, seed) => {
    const t = (input as { resource?: { type?: unknown } } | null)?.resource?.type;
    return heldCaller(seed) && seed.setupGrant !== true && (t === "vault_item" || t === "vault_folder");
  };
  // a changeset's approval is a reviewer's: any agent is held, push or not; a person's own approval is held only for a push to a protected branch
  out["changesets.agent_or_push"] = (input, seed) =>
    heldCaller(seed) || (input as { push?: unknown } | null)?.push === true;
  // the Space's mail provider and its monthly budget are not an agent's to change: the budget is the one limit on what agents spend on the Space key
  out["settings.agent_changes_held"] = (input, seed) =>
    seed.principal.kind !== "person" && HELD_SPACE_SETTINGS.has(String((input as { key?: unknown } | null)?.key));
  // an agent's delete inside work/ on its own computer is its own change; anywhere else asks
  out["computers.deletes_outside_work"] = (input, seed) =>
    seed.principal.kind !== "person" &&
    !/^work\/(?!.*\.\.)/.test(String((input as { path?: unknown } | null)?.path ?? ""));
  // An agent's calendar write waits for a person when it invites someone, and also when the calendar is connected to an outside service (Google, Outlook): the event goes out in the person's name
  // whoever is on it. Vyre's own Personal calendar is the person's own: nothing leaves, nothing waits. A calendar this cannot read holds, it never lets the write through.
  out["calendar.writes_outside"] = async (input, seed) => {
    if (seed.principal.kind === "person") return false;
    const i = (input ?? {}) as { attendees?: unknown; calendarId?: unknown; eventId?: unknown };
    if (Array.isArray(i.attendees) && i.attendees.length > 0) return true;
    const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    if (!asker || !callAs) return true;
    try {
      let calendarId = typeof i.calendarId === "string" ? i.calendarId : "";
      if (!calendarId && typeof i.eventId === "string") {
        const e = (await callAs("calendar.get_event", { eventId: i.eventId }, asker)) as {
          event?: { calendarId?: unknown };
        } | null;
        calendarId = typeof e?.event?.calendarId === "string" ? e.event.calendarId : "";
      }
      if (!calendarId) return true;
      const l = (await callAs("calendar.list_calendars", {}, asker)) as {
        calendars?: { id?: unknown; provider?: unknown }[];
      } | null;
      const c = (l?.calendars ?? []).find((x) => x.id === calendarId);
      return !c || c.provider !== "local";
    } catch {
      return true;
    }
  };
  const fn = exports.get("git")?.["isProtectedCall"];
  if (typeof fn === "function") {
    const isProtected = fn as (ctx: { db: ScopedDb; call: typeof call }, input: unknown) => Promise<boolean>;
    out["git.is_protected"] = (input) => {
      const h = db();
      return h ? isProtected({ db: h, call }, input) : true;
    };
  }
  // A test read sends a Vault key: it goes, without a person, only to a host approved for that item (one a person allowed, or the exact host of the item's own saved address). Anything else waits
  // for a person who may use the item, and so does anything this cannot name: a host it cannot read or an item it cannot resolve holds, it never lets the read through. The host and the item are read
  // with the same functions the card's lookup and the sender use (lib/key-target.ts, seams/key-ref.ts). A person's own read is theirs: the Vault releases the key only if they may use it.
  const approved = exports.get("automations")?.["keyHostApproved"];
  // A Vault key sent to a place the call names (a sync spec's app, a sample read, a site's git repo) goes, without a person, only to a host approved for that item, by the same rule and store as a test read.
  // An agent that may not use the item itself is refused (not held): its person's access does not stand in for its own. Anything this cannot read holds.
  // An agent that may not use the item itself is refused (not held): its person's access does not stand in for its own.
  const mayUse = async (
    ref: { id: string },
    seed: Parameters<NonNullable<(typeof out)[string]>>[1],
    asker: string | undefined,
  ): Promise<void> => {
    if (seed.principal.kind !== "agent") return;
    const r = (await call("access.check", {
      principal: { kind: "agent", id: seed.principal.id },
      ...(asker ? { actingFor: { kind: "person", id: asker } } : {}),
      action: { level: "use" },
      resource: { type: "vault_item", id: ref.id },
    }).catch((e: unknown) => {
      // the checker is a Team capability: a Personal Space answers permission.needs_team, and there the person's own agents use their own items (nothing is shared), so there is nothing to refuse on
      if (e instanceof HostError && e.error.code === "permission.needs_team") return PERSONAL_SPACE;
      return null;
    })) as { decision?: { effect?: unknown } } | typeof PERSONAL_SPACE | null;
    // any other check that could not be made (null) is not a no: the call goes on to the approved-host rule, which holds it; only an answer that is not "allow" refuses
    // access.check knows no chat, so a key named in this one is asked for with the same words as the call itself
    if (r !== null && r !== PERSONAL_SPACE && r.decision?.effect !== "allow" && namedToIt?.(seed, ref.id) !== true)
      throw markRefusal(
        fail("permission.no_grant", seed.trace?.traceId ?? "0".repeat(32), {
          message: "This agent may not use that Vault item, so its key cannot be sent anywhere.",
        }),
      );
  };
  /** What the Gate knows of the site a call names (its source, stored Vault env, and where a preview was built from), read through the sites module. */
  const siteFactsOf = (input: unknown): SiteFacts | null => {
    const i = (input ?? {}) as { siteId?: unknown; branch?: unknown };
    const fn = exports.get("sites")?.["siteFacts"];
    const h = db();
    if (typeof i.siteId !== "string" || typeof fn !== "function" || !h) return null;
    return (fn as (c: { db: ScopedDb }, id: string, branch?: string) => SiteFacts | null)(
      { db: h },
      i.siteId,
      typeof i.branch === "string" ? i.branch : undefined,
    );
  };
  /** The pairs a call makes new, with the source of each as the name the approved-key store keeps; the uploaded files a source names are read as the person the agent works for. */
  const pairsOf = async (
    input: unknown,
    asker: string | undefined,
    trace?: CtxSeed["trace"],
    approved = false,
  ): Promise<{ handle: string; host: string | null }[]> => {
    const siteId = (input as { siteId?: unknown } | null)?.siteId;
    // a yes records the files the build was held to (what the person approved), never a fresh look at files that may have changed since
    const approvedFp = approved && typeof siteId === "string" ? usedGateFp(trace, siteId) : null;
    const read = async (s: SiteSource | null): Promise<SiteSource | null> => {
      if (!s || !(s.folderId || s.fileId)) return s;
      if (approvedFp) return { ...s, fp: approvedFp };
      if (!asker || !callAs) return s;
      const fp = await uploadFingerprint(s, (cap, i) => callAs(cap, i, asker) as Promise<unknown>);
      return fp ? { ...s, fp } : s;
    };
    let facts = siteFactsOf(input);
    if (facts) facts = { ...facts, source: await read(facts.source) };
    const given = await read(sourceOfInput(input));
    // what the Gate judged is what the build must read: the fingerprint of the files this call would build is kept for the handler
    const built = given ?? facts?.source ?? null;
    if (!approved && typeof siteId === "string" && built?.fp) noteGateFp(trace, siteId, built.fp);
    const out: { handle: string; host: string | null }[] = [];
    for (const p of siteKeyPairs(input, facts, given))
      out.push({ handle: p.handle, host: p.source === null ? null : await sourceKeyHost(p.source) });
    return out;
  };
  out["vault.key_host_unapproved"] = async (input, seed) => {
    if (seed.principal.kind === "person") return false;
    // a Vault key that will reach code from a source (a key given to a site as env, a site moved to another source, a preview from elsewhere promoted) goes only where a person approved that key for that source; anything this cannot read holds
    const asker0 = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    // what gets built for production on a site that stores Vault keys is a person's to change
    if (exposesKeys(input, siteFactsOf(input))) return true;
    // a new secret while one is live breaks the webhook GitHub uses until it is given the new one
    if (rotatesLiveSecret(input, siteFactsOf(input))) return true;
    const pairs = await pairsOf(input, asker0, seed.trace);
    if (pairs.length > 0) {
      const h = db();
      if (!h || typeof approved !== "function") return true;
      const asker = asker0;
      for (const pair of pairs) {
        if (pair.host === null) return true;
        const ref = resolveKeyRef(h, pair.handle, asker);
        if (ref === null) return true;
        await mayUse(ref, seed, asker);
        if (!(approved as (d: unknown, id: string, host: string) => boolean)(h, ref.id, pair.host)) return true;
      }
    }
    const use = keySendOf(input);
    // a Vault handle anywhere in the input that no known shape reads holds: the rule cannot tell where it goes
    if (use === undefined) return envHandles(input).length > 0 ? false : carriesHandle(input);
    const h = db();
    if (use.host === null || !h || typeof approved !== "function") return true;
    const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    const ref = resolveKeyRef(h, use.handle, asker);
    if (ref === null) return true;
    await mayUse(ref, seed, asker);
    if ((approved as (d: unknown, id: string, host: string) => boolean)(h, ref.id, use.host)) return false;
    return !asker || !callAs ? true : !(await ownAddress(callAs, asker, ref.id, use.host));
  };
  // A production deploy: the key rule, and the host's branch protection. A person's own deploy is one step; a deploy that only runs as a person because a push asked for it (origin sites-push) is not.
  out["sites.deploy_gate"] = async (input, seed) => {
    const push = seed.origin === "sites-push";
    if (seed.principal.kind === "person" && !push) return false;
    // the files a non-person's call says it is for must be the files the Gate reads: another claim is other code, and a person decides
    const claimed = (input as { fp?: unknown } | null)?.fp;
    if (typeof claimed === "string" && seed.principal.kind !== "person") {
      const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
      const src = siteFactsOf(input)?.source;
      const read =
        src && (src.folderId || src.fileId) && asker && callAs
          ? await uploadFingerprint(src, (cap, i) => callAs(cap, i, asker) as Promise<unknown>)
          : null;
      if (read !== claimed) return true;
    }
    if (protectionHolds(siteFactsOf(input))) return true;
    if (seed.principal.kind === "person") return false;
    return out["vault.key_host_unapproved"]!(input, seed);
  };
  // A command an agent writes (a scheduled job, a worker) runs in the site's image with the site's production env: the Vault keys it stores. So it is held for a person under the same rule as a deploy of
  // that site's code: only a site that stores Vault keys or has a database addon (a site that cannot be read as stored is held too), and only for a non-person. A person's own job is one step. Pausing a job, running it, or
  // restarting a worker changes no command and is never held. Putting a backup back replaces the live database, which no key rule can bound: held for any non-person.
  // The site's own database (a Postgres or Redis addon) puts its password in the production env too (DATABASE_URL, PGPASSWORD, REDIS_URL), from a sealed row that is not a Vault key: it counts as a key.
  const hasAddon = (input: unknown): boolean => {
    const id = (input as { siteId?: unknown } | null)?.siteId;
    const h = db();
    return (
      typeof id === "string" &&
      h !== null &&
      h.all("SELECT 1 AS x FROM sites_addon WHERE site_id = ? LIMIT 1", id).length > 0
    );
  };
  const storesKeys = (input: unknown): boolean => {
    const f = siteFactsOf(input);
    return f === null || f.env.length > 0 || hasAddon(input);
  };
  const argsOf = (input: unknown): Record<string, unknown> => {
    const a = (input as { args?: unknown } | null)?.args;
    return a !== null && typeof a === "object" ? (a as Record<string, unknown>) : {};
  };
  out["sites.run_gate"] = (input, seed) => seed.principal.kind !== "person" && storesKeys(input);
  out["sites.run_update_gate"] = (input, seed) =>
    seed.principal.kind !== "person" &&
    (input as { command?: unknown } | null)?.command !== undefined &&
    storesKeys(input);
  out["sites.ops_gate"] = (input, seed) => {
    if (seed.principal.kind === "person") return false;
    const action = (input as { action?: unknown } | null)?.action;
    if (action === "backup_restore" || action === "backup_download") return true;
    if (action === "backup_delete" || action === "job_delete" || action === "worker_remove") return true;
    if (action === "job_create" || action === "worker_add") return storesKeys(input);
    if (action === "job_update") return argsOf(input)["command"] !== undefined && storesKeys(input);
    return false;
  };
  // saving work as an agent makes a new agent from it: an agent asking waits for a person's yes (the same hold runs.node.save_as_agent has on its own)
  // an agent raising a limit (or taking it away) is an agent giving itself more of the Space's money: held. Lowering one, or setting the first, goes through. A limit this cannot read holds.
  const budgetRaises = (input: unknown): boolean => {
    const fn = exports.get("runs")?.["budgetRaise"];
    const h = db();
    if (typeof fn !== "function" || !h) return true;
    try {
      return (fn as (c: { db: ScopedDb }, i: unknown) => boolean)({ db: h }, input);
    } catch {
      return true;
    }
  };
  out["runs.budget_raise_gate"] = (input, seed) => seed.principal.kind !== "person" && budgetRaises(input);
  // saving work as an agent makes a new agent. A limit raised through the tool is not held here: the tool calls runs.budget.set, which holds it under the spend act, so both doors have one rule
  out["runs.ops_gate"] = (input, seed) =>
    seed.principal.kind !== "person" && (input as { action?: unknown } | null)?.action === "save_as_agent";
  out["vault.after_approved_key_use"] = async (input, seed) => {
    const use = keySendOf(input);
    const h = db();
    const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    // the keys that were to reach code from a source: each pair is approved, by the person who pressed yes
    const pairs = await pairsOf(input, asker, seed.trace, true);
    if (pairs.length > 0 && h && asker && callAs) {
      const approver = seed.approvedBy?.startsWith("usr_") ? seed.approvedBy : asker;
      for (const pair of pairs) {
        if (pair.host === null) continue;
        const ref = resolveKeyRef(h, pair.handle, asker);
        if (ref !== null)
          await callAs("automations.key_hosts.allow", { vaultItemId: ref.id, host: pair.host }, approver).catch(
            () => undefined,
          );
      }
    }
    if (use === undefined || use.host === null || !h || !asker || !callAs) return pairs.length > 0;
    const ref = resolveKeyRef(h, use.handle, asker);
    if (ref === null) return false;
    // through the capability the key's own page uses: it checks that the approving person may use the item. The host is recorded as approved by the person who pressed yes, not the one the agent works for
    const approver = seed.approvedBy?.startsWith("usr_") ? seed.approvedBy : asker;
    await callAs("automations.key_hosts.allow", { vaultItemId: ref.id, host: use.host }, approver).catch(
      () => undefined,
    );
    return true;
  };
  out["automations.key_host_unapproved"] = async (input, seed) => {
    if (seed.principal.kind === "person") return false;
    const host = keyReadHost(input);
    const h = db();
    if (host === null || !h || typeof approved !== "function") return true;
    const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    const ref = resolveKeyRef(h, (input as { vaultItemId?: unknown } | null)?.vaultItemId, asker);
    if (ref === null) return true;
    // the key is sent as the person the agent acts for, so the agent's own right to it is asked here, approved host or not
    await mayUse(ref, seed, asker);
    if ((approved as (d: unknown, id: string, host: string) => boolean)(h, ref.id, host)) return false;
    const hold = !asker || !callAs ? true : !(await ownAddress(callAs, asker, ref.id, host));
    // the held row keeps the item this hold resolved, not the handle: the send after a yes uses that item, or refuses if the handle now leads elsewhere (a newer Mine item)
    if (hold && input && typeof input === "object")
      (input as { vaultItemId?: unknown }).vaultItemId = `${ref.id}${ref.field ? `.${ref.field}` : ""}`;
    return hold;
  };
  // the web step of an automation that only reads: whose step it is decides, not whom the Run acts as. One no agent had a hand in goes on without a question
  out["automations.agents_web_read"] = (_input, seed) => {
    const step = (seed as { step?: CtxSeed["step"] }).step;
    return step?.wrote !== undefined || step?.chosen !== undefined;
  };
  // Binding a Vault key to a connector (connections.create, connections.set_secret) sends that key to the connector's domains from then on. An agent's binding waits for a person unless every one of
  // those domains is approved for every key it binds; anything this cannot read (the connector, a domain, a key) holds. A person's own binding is theirs, and records the domains for the key.
  // chrome_read is an outward read from the Space: an agent opens, without a person, only the exact address its own search showed it in this turn, or a host on the person's Browser connections list. Any other
  // address is a place the agent chose itself (and could carry something out in its path), so it waits for a person. A person's own read is theirs. Anything this cannot read holds.
  out["computers.web_read_unapproved"] = async (input, seed) => {
    if (seed.principal.kind === "person") return false;
    const host = hostOf(String((input as { url?: unknown } | null)?.url ?? ""));
    // an address that is not a web address is refused by the read itself with its reason; it is never held for a person to approve
    if (host === null || exactUrl(String((input as { url?: unknown } | null)?.url ?? "")) === null) return false;
    // an address that carries a secret of a known shape is refused by the read itself too: no card is made for a read that cannot succeed
    if (scan(String((input as { url?: unknown } | null)?.url ?? "").slice(0, 4000)).length > 0) return false;
    if (
      searchShowed(webTurnKey(seed.principal.id, seed.thread), String((input as { url?: unknown } | null)?.url ?? ""))
    )
      return false;
    const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    if (!asker || !callAs) return true;
    try {
      const l = (await callAs("browser.sites.list", {}, asker)) as { sites?: { host?: unknown }[] } | null;
      return !(l?.sites ?? []).some(
        (x) => typeof x.host === "string" && (host === x.host || host.endsWith(`.${x.host}`)),
      );
    } catch {
      return true;
    }
  };
  // a person binding a key themselves approves the connector's domains for it, through the same capability their press on the key's page uses (it checks they may use the key)
  const personBinds = async (input: unknown, person: string): Promise<void> => {
    if (!callAs) return;
    const i = (input ?? {}) as {
      connector?: unknown;
      secrets?: unknown;
      connectionId?: unknown;
      handle?: unknown;
      bound?: unknown;
    };
    const bound = i.bound === true && typeof i.connectionId === "string" ? (handlesOf?.(i.connectionId) ?? null) : null;
    const refs: string[] =
      i.bound === true
        ? (bound?.handles ?? [])
        : i.secrets && typeof i.secrets === "object"
          ? Object.values(i.secrets as Record<string, unknown>).filter((v): v is string => typeof v === "string")
          : typeof i.handle === "string"
            ? [i.handle]
            : [];
    if (refs.length === 0) return;
    try {
      let connector = typeof i.connector === "string" ? i.connector : (bound?.connector ?? "");
      if (connector === "" && typeof i.connectionId === "string")
        connector = String(
          (
            (await call("connections.get", { connectionId: i.connectionId })) as {
              connection?: { connector?: unknown };
            } | null
          )?.connection?.connector ?? "",
        );
      const got = (await call("connectors.get", { key: connector })) as { connector?: { domains?: unknown } } | null;
      const domains = Array.isArray(got?.connector?.domains)
        ? (got!.connector!.domains as unknown[]).filter((x): x is string => typeof x === "string")
        : [];
      for (const ref of refs)
        for (const host of domains)
          await callAs("automations.key_hosts.allow", { vaultItemId: ref, host }, person).catch(() => undefined);
    } catch {
      /* nothing recorded: the binding's requests then wait for a person at run time */
    }
  };
  // called by the Gate after a person's binding succeeded, never before: only a binding that exists approves its hosts
  out["automations.after_person_bind"] = async (input, seed) => {
    if (seed.principal.kind === "person") await personBinds(input, seed.principal.id);
    return false;
  };
  out["automations.bind_hosts_unapproved"] = async (input, seed) => {
    if (seed.principal.kind === "person") return false; // a person's own binding: its hosts are recorded after it succeeds (seen, below)
    const i = (input ?? {}) as { connector?: unknown; secrets?: unknown; connectionId?: unknown; handle?: unknown };
    let connector = typeof i.connector === "string" ? i.connector : "";
    const refs: string[] =
      i.secrets && typeof i.secrets === "object"
        ? Object.values(i.secrets as Record<string, unknown>).filter((v): v is string => typeof v === "string")
        : typeof i.handle === "string"
          ? [i.handle]
          : [];
    // no key named: nothing to approve a host for, but the connection still sends to the connector's hosts. A connector that is built in, or that already has a connection (a person's, or one a person let through), is known; a first connection to one an agent defined waits.
    if (refs.length === 0) {
      if (connector === "" && typeof i.connectionId === "string") return false; // a change to a connection that exists: it was let through when it was made
      try {
        const known = ((await call("connectors.get", { key: connector })) as { connector?: { builtin?: unknown; connections?: unknown } } | null)?.connector;
        return !(known?.builtin === true || (typeof known?.connections === "number" && known.connections > 0));
      } catch {
        return true;
      }
    }
    const h = db();
    if (!h || typeof approved !== "function") return true;
    // a key the agent was not given is refused here: a person's yes could not make the connection work, so nobody is asked
    const forWhom = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
    for (const ref of refs) {
      const key = resolveKeyRef(h, ref, forWhom);
      if (key) await mayUse(key, seed, forWhom);
    }
    try {
      if (connector === "" && typeof i.connectionId === "string")
        connector = String(
          (
            (await call("connections.get", { connectionId: i.connectionId })) as {
              connection?: { connector?: unknown };
            } | null
          )?.connection?.connector ?? "",
        );
      const got = (await call("connectors.get", { key: connector })) as { connector?: { domains?: unknown } } | null;
      const domains = Array.isArray(got?.connector?.domains) ? (got!.connector!.domains as unknown[]) : null;
      if (!domains || domains.length === 0 || !domains.every((x) => typeof x === "string")) return true;
      const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
      for (const ref of refs) {
        const r = resolveKeyRef(h, ref, asker);
        if (!r) return true;
        for (const raw of domains as string[]) {
          const host = hostOfUrl(`https://${raw}/`);
          if (host === null) return true;
          if ((approved as (d: unknown, id: string, host: string) => boolean)(h, r.id, host)) continue;
          if (!asker || !callAs || !(await ownAddress(callAs, asker, r.id, host))) return true;
        }
      }
      return false;
    } catch {
      return true;
    }
  };
  const danger = exports.get("terminal")?.["isDangerCall"];
  // a destructive or elevated command is held for a yes whatever the mode; an unreadable call counts as destructive
  if (typeof danger === "function")
    out["terminal.is_danger"] = (input) => (danger as (ctx: unknown, input: unknown) => Promise<boolean>)(null, input);
  return out;
}

/**
 * What the Gate parks a deploy as: when a sites.deploy names no commit, the branch's head at hold time is written into the parked input (read as the person the call works for, with the site's own token, within a few seconds), so the card shows it and
 * the yes builds exactly it. For a deploy that is not a person's own (an agent's, or one a push asked for) on a site that comes from a repo, a head that cannot be read, or not within the time, refuses: parked unpinned, the yes would build whatever the head
 * is later. A person's own deploy is parked as it was asked.
 */
export function pinnedDeploy(
  callAs: () => ((cap: string, input: unknown, person: string) => Promise<unknown>) | null,
  timeoutMs = 5_000,
  /** What a goal's owner allowed it, in words (goal-gives.ts). */
  may: (goalId: string) => string[] = () => [],
): NonNullable<GateHookDeps["pin"]> {
  return async (cap, input, seed) => {
    const i = (input ?? {}) as { siteId?: unknown; commit?: unknown; key?: unknown; goalId?: unknown };
    // an action in an outside app is parked with the hosts the connector declares now, which the card shows: the yes covers those hosts only, and the call is refused if the connector declares others when it runs.
    // Only the Gate sets this: whatever list the caller named is replaced by the one read here, so an agent cannot pick the hosts its own approval is checked against
    if (cap === "connectors.run" && typeof i.key === "string") {
      const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : seed.principal.kind === "person" ? seed.principal.id : undefined;
      const read = callAs();
      const got = asker && read ? ((await read("connectors.get", { key: i.key }, asker).catch(() => null)) as { connector?: { domains?: unknown } } | null) : null;
      const hosts = got?.connector?.domains;
      if (Array.isArray(hosts) && hosts.every((x) => typeof x === "string")) return { ...(input as object), expectHosts: [...hosts].sort() };
      throw fail("validation.precondition_failed", seed.trace?.traceId ?? "0".repeat(32), {
        message: "Couldn't read which hosts this connector sends to, so there is nothing to ask about. Try again.",
      });
    }
    // the start of a goal is parked with the goal as it is now, which the card shows: the yes covers that goal only, and goals.confirm refuses when it is another by then. What the caller sent as shown is replaced
    if ((cap === "goals.confirm" || cap === "goals.resume") && typeof i.goalId === "string") {
      const asker = seed.actingFor?.startsWith("usr_") ? seed.actingFor : seed.principal.kind === "person" ? seed.principal.id : undefined;
      const read = callAs();
      const shown = asker && read ? await goalTerms(await read("goals.get", { goalId: i.goalId }, asker).catch(() => null)) : null;
      // a paused goal gets back what its owner allowed it, so the card names that too
      if (shown) return { ...(input as object), shown: cap === "goals.resume" ? { ...shown, may: may(i.goalId) } : shown };
      throw fail("validation.precondition_failed", seed.trace?.traceId ?? "0".repeat(32), {
        message: "Couldn't read this goal, so there is nothing to ask about. Try again.",
      });
    }
    if (cap !== "sites.deploy" || typeof i.siteId !== "string" || typeof i.commit === "string") return input;
    const own = seed.principal.kind === "person" && seed.origin !== "sites-push";
    const asker = seed.actingFor?.startsWith("usr_")
      ? seed.actingFor
      : seed.principal.kind === "person"
        ? seed.principal.id
        : undefined;
    const read = callAs();
    type Head = { head?: unknown; repo?: unknown; branch?: unknown } | null;
    let r = null as Head;
    if (asker && read) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      r = (await Promise.race([
        read("sites.head_check", { siteId: i.siteId }, asker).catch(() => null),
        new Promise<null>((res) => {
          timer = setTimeout(() => res(null), timeoutMs);
        }),
      ]).finally(() => clearTimeout(timer))) as Head;
    }
    if (typeof r?.head === "string" && /^[0-9a-f]{40}$/.test(r.head)) return { ...(input as object), commit: r.head };
    // not read: a person's own call goes as asked; anything else on a repo site (or one that could not be told) refuses
    if (own || (r !== null && r.repo !== true)) return input;
    throw fail("validation.precondition_failed", seed.trace?.traceId ?? "0".repeat(32), {
      message: `Couldn't read ${typeof r?.branch === "string" && r.branch ? r.branch : "the branch"} to show what would deploy. Try again.`,
    });
  };
}
