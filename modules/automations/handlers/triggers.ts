// Starting Runs of an Automation and the trigger consumer (spec 2.12, 3.7; ARCH 7.7).
// A Run pins the definition version it started on and the principal it acts as (the owner for a Personal Automation, the Automation's own Service principal for a Space one);
// both are kept in automations_runs for the executor. Events that trigger Automations carry `origin` and `depth`: an Automation does not retrigger itself unless allowed, and a chain
// stops at depth 8 (the setting can only lower it).
// DECISION: the depth of an event is the number of Automation hops behind it (0 for a person's or a connector's). `fire` drops depth >= the limit, so the ninth hop never starts.
// DECISION: `automations.stop` without a run id stops every active Run of the Automation and pauses it; with `pause: false` it only stops the Runs.
import { skipForLicense } from "../../../lib/license-skip.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { registry } from "../../../generated/registry.ts";
import { validateDefinition, webhookSecretMatches } from "./defs.ts";
import { buttonType, noButtonLine } from "../button.ts";
import { withoutSealed } from "../../../lib/flow-reads.ts";
import { listsNamed } from "../reads.ts";
import { AGENT_ORIGIN, agentStarted, causedBy, setOffByItself } from "../../../lib/run-origin.ts";
import { versionWritten } from "../authors.ts";
import { ONE, nameTold } from "../name-told.ts";
import { claimable } from "../unkept.ts";
import { allPersons } from "../grants.ts";
import { conditionKeys, whole } from "./whole.ts";
import { explainNews, isNews, maySeeNews, newsNamed, newsPayload, noteTouched, ownDoing } from "./happening.ts";
import {
  allAutomations,
  clean,
  emitAuto,
  findAutomation,
  findDraft,
  findRunLink,
  pastEvents,
  getAutomation,
  isOwner,
  listChildLinks,
  me,
  principalFor,
  raise,
  readPolicy,
  saveRunLink,
  serviceFor,
  touch,
  vaultAllowlist,
  versionDefinition,
} from "../projections.ts";
import { agentChoices, readSoFar, withReads } from "../authors.ts";
import type { AutoCtx, Automation, ChosenBy, Definition, Policy, RunLink, RunScope, TriggerRef } from "../projections.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TRIGGERS = new Map(registry.triggers.map((t) => [t.key, t] as const));
const rand = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
export type DropReason = "self_trigger" | "depth_limit" | "paused" | "filter_error" | "outsider";

export interface StartOpts {
  trigger: string;
  payload: unknown;
  test: boolean;
  depth: number;
  origin?: string | undefined;
  eventId?: string | undefined;
  version?: number | undefined;
  parentRun?: string | undefined;
  /** The older Run whose start this one is given again: what that one read stays closed here too. */
  given?: string | undefined;
  key: string;
  principal?: { kind: "person" | "service"; id: string } | undefined;
  scope?: RunScope | undefined;
  /** Run this draft instead of the pinned version (a test of what the person is looking at). */
  draftDefinition?: Definition | undefined;
  /** Park the new Run before anyone is told it started, so a loop slot does not run ahead of the concurrency cap. */
  hold?: boolean | undefined;
  chosenBy?: ChosenBy | undefined;
}

/** Who filled in what a Run starts with, when that is an agent (one from outside too, also when it acts as its person). A Run started by a step of another Run carries on what that one remembers. */
function chooser(ctx: AutoCtx, filled: boolean): ChosenBy | undefined {
  if (filled && (ctx.principal.kind === "agent" || ctx.origin === "mcp"))
    return clean({
      agentId: ctx.principal.kind === "agent" ? ctx.principal.id : undefined,
      person: ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor,
      threadId: ctx.thread,
      reads: readSoFar(ctx),
    });
  const from = ctx.run === undefined ? undefined : loadRunPlan(ctx, ctx.run);
  return from && setOffBy(ctx.db, from);
}

/**
 * Who set a Run off, worked out where the Run is linked (startRun, linkAgain) from the call that makes it: no action hands it over or copies it from an older Run. One agent anywhere is enough: the caller, the Run
 * whose step called, or the Run this one repeats or belongs to. A repeat made elsewhere is told by its event (`by`); one that names nobody counts as an agent's, so it is held to an agent's rules.
 */
function startedAs(ctx: AutoCtx, told: string | undefined, parent: string | undefined, by?: { actor?: string | undefined; runId?: string | undefined }): string | undefined {
  const before = parent === undefined ? undefined : findRunLink(ctx.db, parent)?.origin;
  if (before?.startsWith(AGENT_ORIGIN)) return before;
  const who = by ? by.actor : ctx.principal.id;
  if (!who || (by ? who.startsWith("agt_") : ctx.principal.kind === "agent")) return `${AGENT_ORIGIN}${who || "unknown"}`;
  const inside = by ? by.runId : ctx.run;
  const plan = inside === undefined ? undefined : loadRunPlan(ctx, inside);
  return plan && !plan.byPerson ? causedBy(plan.link.automationId, false, atWork(plan.link)) : told;
}

/** Link the Run that repeats `old`, and say it started. */
function linkAgain(ctx: AutoCtx, a: Automation, old: RunLink, runId: string, o: { version: number; test: boolean; by?: { actor?: string | undefined; runId?: string | undefined } }): void {
  const origin = startedAs(ctx, old.origin, old.runId, o.by);
  saveRunLink(ctx.db, clean({ ...old, runId, version: o.version, origin, parentRun: old.runId, principal: principalFor(a), startedAt: ctx.now() }) as RunLink);
  emitAuto(ctx, "automation.run_started", a.id, clean({ runId, trigger: old.trigger, version: o.version, test: o.test, depth: old.depth, origin }));
}

/** Is an agent at work behind this Run, as against only having written a job somewhere before it? */
export const atWork = (link: RunLink): boolean => agentStarted(link.origin) || (link.chosenBy !== undefined && !link.chosenBy.wroteOnly);

/** The agent behind what a Run sets off: the one that filled in its start, else the one that wrote a step of it. */
export const setOffBy = (db: AutoCtx["db"], run: { link: RunLink; definition: Definition }): ChosenBy | undefined => {
  const wrote = agentChoices(db, run.link, run.definition).any;
  if (run.link.chosenBy) return withReads(run.link.chosenBy, [wrote]);
  return wrote && !atWork(run.link) ? { ...wrote, wroteOnly: true } : wrote;
};

/** The record in what set a Run off, and the fields of it the payload carries. */
function startedBy(payload: unknown): { type: string; recordId: string; fields: string[] } | undefined {
  const p = payload as { type?: unknown; recordId?: unknown; record?: unknown; changed?: unknown } | null;
  if (typeof p?.type !== "string" || typeof p.recordId !== "string") return undefined;
  const names = [p.record, p.changed].flatMap((v) => (v && typeof v === "object" ? Object.keys(v) : []));
  return { type: p.type, recordId: p.recordId, fields: [...new Set(names)] };
}

/** Create the Run through runs.start, pin the version and principal, say so. Repeating the same key returns the same Run and emits nothing. */
export async function startRun(ctx: AutoCtx, a: Automation, o: StartOpts): Promise<string> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Runs are not available right now.");
  const version = o.version ?? a.version;
  if (versionDefinition(ctx.db, a.id, version) === undefined)
    raise(ctx, "validation.not_found", "That version does not exist.", { reason: "no_version", version });
  const started = (await ctx.call(
    "runs.start",
    clean({
      kind: o.test ? "automation_test" : "automation",
      name: await nameTold(ctx, a),
      owner: a.ownerId,
      subject: { type: "automation", id: a.id },
      definitionVersion: version,
      parentRun: o.parentRun,
      given: o.given,
      idempotencyKey: o.key,
      read: startedBy(o.payload),
    }),
  )) as { runId: string };
  if (findRunLink(ctx.db, started.runId)) return started.runId;
  const origin = startedAs(ctx, o.origin, o.parentRun);
  const link: RunLink = clean({
    runId: started.runId,
    automationId: a.id,
    version,
    trigger: o.trigger,
    test: o.test,
    payload: o.payload,
    depth: o.depth,
    origin,
    eventId: o.eventId,
    principal: o.principal ?? principalFor(a),
    parentRun: o.parentRun,
    startedAt: ctx.now(),
    scope: o.scope,
    draftDefinition: o.draftDefinition,
    chosenBy: o.chosenBy,
  }) as RunLink;
  saveRunLink(ctx.db, link);
  // A held iteration is waiting before run_started, so the drive consumer finds it parked and leaves it there.
  if (o.hold) await ctx.call("runs.mark_waiting", { runId: started.runId, reason: "background", on: "a loop slot" });
  emitAuto(
    ctx,
    "automation.run_started",
    a.id,
    clean({ runId: started.runId, trigger: o.trigger, version, test: o.test, depth: o.depth, origin }),
  );
  return started.runId;
}

/** The lists a definition's steps name. A type written as a template is not a name. */
type Reads = { person?: string; tester?: boolean; lists: string[] };
/** Only the live version of an automation that is on reads as whoever turned it on, and only the lists named both then and now.
 * A test, a draft, or one that is off, may have been changed since by somebody who sees less: only a test reads then, as the person testing.
 * Who pressed is never taken from the payload: a repeated Run carries the first press. */
export function readsOf(a: Automation, definition: Definition, link: RunLink): Reads {
  const live = a.status === "on" && !link.test && !link.draftDefinition;
  const tester = !live && link.principal.kind === "person" ? link.principal.id : undefined;
  const person = live ? a.runsAs : tester;
  const now = listsNamed(live ? a.definition : definition);
  return {
    ...(person ? { person } : {}),
    ...(tester ? { tester: true } : {}),
    lists: listsNamed(definition).filter((t) => now.includes(t)),
  };
}

/** Did a person write all of it, and did no agent start the Run? One part of an agent is enough for no. So is a part whose writer nobody kept, and a draft. */
function allByPerson(db: AutoCtx["db"], link: RunLink, definition: Definition): boolean {
  if (link.draftDefinition || link.origin?.startsWith(AGENT_ORIGIN)) return false;
  return allPersons(versionWritten(db, link.automationId, link.version)[0]?.authors ?? [], definition);
}

/** Is it only that nobody kept who wrote it? Then a person can say on its page that it is theirs. The page asks about the version it is at now, so a Run of an earlier one is not sent there. */
const canBeSettled = (db: AutoCtx["db"], link: RunLink, a: Automation): boolean =>
  !link.draftDefinition && !link.origin?.startsWith(AGENT_ORIGIN) && link.version === a.version && claimable(db, a.id, a.version, a.ownerId) !== undefined;

/** What the executor needs for a Run: the pinned definition, what started it, the principal and the vault names a Space Automation may use.
 * A Space Automation reads records as whoever turned it on, and only the lists its steps name, both now and in the version this Run is of. */
export function loadRunPlan(
  ctx: Pick<AutoCtx, "db">,
  runId: string,
): { link: RunLink; definition: Definition; vault: string[]; byPerson: boolean; unkept?: true; reads?: Reads } | undefined {
  const link = findRunLink(ctx.db, runId);
  if (!link) return undefined;
  const definition = link.draftDefinition ?? versionDefinition(ctx.db, link.automationId, link.version);
  if (!definition) return undefined;
  const a = findAutomation(ctx.db, link.automationId);
  const byPerson = allByPerson(ctx.db, link, definition);
  return {
    ...(a?.kind === "space" ? { reads: readsOf(a, definition, link) } : {}),
    link,
    definition,
    byPerson,
    ...(!byPerson && a && canBeSettled(ctx.db, link, a) ? { unkept: true } : {}),
    vault: link.principal.kind === "service" ? vaultAllowlist(ctx.db, link.automationId) : [],
  };
}

// ---- test, run, retry, replay, stop ----

function usable(ctx: AutoCtx, a: Automation): void {
  if (a.status === "paused")
    raise(ctx, "validation.precondition_failed", a.pausedReason ?? "This automation is paused.", { reason: "paused" });
}

/** A personal automation starts only as its owner. Its own service may start it, and so may a host service (the schedule clock). A Space automation does not use this rule. */
function onlyAsOwner(ctx: AutoCtx, a: Automation): void {
  if (a.kind !== "personal") return;
  if (isOwner(ctx, a) || isTrustedService(ctx.principal)) return;
  if (ctx.principal.kind === "service" && ctx.principal.id === serviceFor(a.id)) return;
  raise(ctx, "permission.not_found", "A personal automation runs only as its owner.");
}
function mustBeValid(ctx: AutoCtx, a: Automation): void {
  const issues = validateDefinition(a.definition, readPolicy(ctx.db));
  const bad = issues.find((i) => i.severity === "error");
  if (bad) raise(ctx, "validation.precondition_failed", bad.message, { reason: "invalid_definition", issues });
}

/** What an older Run was started with, as far as the person may see it; null when it is gone, or it read or was handed something closed to them. */
async function startAsSeen(ctx: AutoCtx, link: RunLink): Promise<unknown> {
  const log = (await ctx.call?.("runs.steps", { runId: link.runId, limit: 1 }).catch(() => null)) as { closed?: boolean } | null | undefined;
  return !log || log.closed ? null : payloadAsSeen(ctx, me(ctx), link.payload);
}

export async function test(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId);
  onlyAsOwner(ctx, a);
  const key: string = input.trigger ?? a.definition.triggers[0]?.key ?? "manual";
  const def = TRIGGERS.get(key);
  if (!def) raise(ctx, "validation.bad_input", `There is no trigger called ${key}.`);
  // the draft is what the person is looking at: test it, not the last saved version (AUTOMATIONS-BUILD-RC29, 1f)
  const draft = input.draft === true ? findDraft(ctx.db, a.id) : undefined;
  const past = typeof input.eventRunId === "string" ? findRunLink(ctx.db, input.eventRunId) : undefined;
  if (typeof input.eventRunId === "string" && (!past || past.test || past.trigger !== key))
    raise(ctx, "validation.precondition_failed", "That past event is not there any more. Pick another.", {
      reason: "no_event",
    });
  const pastPayload = past === undefined ? undefined : await startAsSeen(ctx, past);
  if (past !== undefined && pastPayload === null)
    raise(ctx, "validation.precondition_failed", "That past event is not there any more. Pick another.", {
      reason: "no_event",
    });
  // a real thing that happened (a row of the event log), or a real record as it is now: the Run reads what a live Run would have read
  const real =
    input.sample === undefined && past === undefined
      ? await realPayload(ctx, draft?.definition ?? a.definition, key, input)
      : undefined;
  const runId = await startRun(ctx, a, {
    trigger: real?.trigger ?? key,
    payload: input.sample ?? pastPayload ?? real?.payload ?? def.sample,
    test: true,
    given: past?.runId,
    depth: 0,
    version: input.version,
    key: `test:${a.id}:${ctx.now()}:${rand()}`,
    principal: { kind: "person", id: me(ctx) },
    ...(draft ? { draftDefinition: draft.definition } : {}),
    chosenBy: past?.chosenBy ?? chooser(ctx, true),
  });
  return { runId };
}

/**
 * The payload a test starts from when the person picked something real: one event of the log (`eventId`), or one record (`recordId`), which is read as the newest thing that happened to it, or as it is
 * now when the log holds nothing for it. The trigger is the one of this definition that listens for that event. Nothing is checked against the filter: a test shows what the steps would do with it.
 */
async function realPayload(
  ctx: AutoCtx,
  def: Definition,
  key: string,
  input: In,
): Promise<{ trigger: string; payload: unknown } | undefined> {
  if (!ctx.call || (typeof input.eventId !== "string" && typeof input.recordId !== "string")) return undefined;
  const gone = (): never =>
    raise(ctx, "validation.precondition_failed", "That is not there any more. Pick another.", { reason: "no_event" });
  type Row = { id: string; type: string; at: number; payload: Record<string, unknown> };
  let row: Row | undefined;
  if (typeof input.eventId === "string") {
    row = ((await ctx.call("events.get", { eventId: input.eventId }).catch(() => null)) as { event?: Row } | null)
      ?.event;
    if (!row) gone();
  } else {
    const page = (await ctx
      .call("events.list", { subject: { type: "record", id: input.recordId }, limit: 500 })
      .catch(() => null)) as { events?: Row[] } | null;
    const listened = new Set(def.triggers.flatMap(eventsFor));
    row = (page?.events ?? []).filter((e) => listened.has(e.type)).sort((x, y) => y.at - x.at)[0];
  }
  if (row) {
    const ev: LoggedEvent = { id: row.id, type: row.type, payload: row.payload ?? {} };
    const ref = def.triggers.find((t) => eventsFor(t).includes(ev.type));
    if (ref?.key === "happening" && !maySeeNews(ctx, me(ctx), ev.type, ev.payload)) gone();
    const trigger = ref?.key ?? key;
    return { trigger, payload: triggerPayload(trigger, ev) };
  }
  // nothing in the log for this record: it is read as it stands, as a change that touched nothing
  if (typeof input.recordType !== "string") gone();
  const got = (await ctx
    .call("records.get", { type: input.recordType, recordId: input.recordId })
    .catch(() => null)) as {
    record?: { fields?: unknown; version?: number };
  } | null;
  if (!got?.record) gone();
  const trigger = def.triggers.find((t) => t.key === "record_change")?.key ?? key;
  return {
    trigger,
    payload: clean({
      record: withoutSealed(got!.record!.fields),
      recordId: input.recordId,
      type: input.recordType,
      op: "updated",
      fields: [],
      changed: {},
      version: got!.record!.version,
    }),
  };
}
/** The events one trigger of a definition waits for. */
export const eventsFor = (ref: TriggerRef): string[] => (ref.key === "happening" ? newsNamed(ref) : eventNames(ref.key));
const eventNames = (key: string): string[] => {
  const src = TRIGGERS.get(key)?.source as { event?: string; events?: string[] } | undefined;
  return src?.events ?? (src?.event ? [src.event] : []);
};

/** Real past events a test can be tried on: this trigger's earlier starts, newest first, each with a plain line. */
export async function testEvents(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId);
  onlyAsOwner(ctx, a);
  const key: string = input.trigger ?? a.definition.triggers[0]?.key ?? "manual";
  const links = pastEvents(ctx.db, key, 8, a.id);
  const events: Array<{ runId: string; at: number; payload: unknown }> = [];
  for (const l of links) {
    const payload = await startAsSeen(ctx, l);
    if (payload !== null) events.push({ runId: l.runId, at: l.startedAt, payload });
  }
  return { events, sample: TRIGGERS.get(key)?.sample ?? {} };
}

async function mustHaveButton(ctx: AutoCtx, def: Definition, pressed?: unknown): Promise<void> {
  const type = buttonType(def, pressed);
  const line = type ? await noButtonLine(ctx, type) : undefined;
  if (line) raise(ctx, "validation.precondition_failed", line, { reason: "no_button_field", type });
}

export async function run(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId);
  onlyAsOwner(ctx, a);
  usable(ctx, a);
  mustBeValid(ctx, a);
  const key: string = input.trigger ?? "manual";
  const def = TRIGGERS.get(key);
  if (!def) raise(ctx, "validation.bad_input", `There is no trigger called ${key}.`);
  const manual = "manual" in def.source || "button" in def.source;
  if (!manual)
    raise(ctx, "validation.precondition_failed", "Only the manual and button triggers start by hand.", {
      reason: "not_manual",
      trigger: key,
    });
  const payload =
    key === "manual"
      ? { startedBy: me(ctx), ...(input.payload ? { input: input.payload } : {}) }
      : { ...(input.payload ?? {}), pressedBy: me(ctx) };
  if (key === "button") await mustHaveButton(ctx, a.definition, (payload as { type?: unknown }).type);
  const runId = await startRun(ctx, a, {
    trigger: key,
    payload,
    test: false,
    depth: 0,
    key: `run:${a.id}:${input.idempotencyKey}`,
    chosenBy: chooser(ctx, Object.keys(input.payload ?? {}).length > 0),
  });
  return { runId };
}

export async function retry(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId);
  const old = findRunLink(ctx.db, input.runId);
  if (!old || old.automationId !== a.id)
    raise(ctx, "validation.precondition_failed", "That run does not belong to this automation.", {
      reason: "not_a_run_of_this",
    });
  usable(ctx, a);
  if (!ctx.call) raise(ctx, "internal.unavailable", "Runs are not available right now.");
  const from: string | undefined = input.fromStep ?? (await unfinishedStep(ctx, old.runId));
  const r = (await ctx.call("runs.retry", clean({ runId: old.runId, fromStep: input.fromStep }))) as { runId: string };
  if (!findRunLink(ctx.db, r.runId)) {
    await carryFinishedChildren(ctx, old.runId, r.runId, from);
    linkAgain(ctx, a, old, r.runId, { version: old.version, test: old.test });
  }
  return { runId: r.runId };
}

/** The step a retry goes on from: the first that did not finish (the same rule as runs.retry). */
async function unfinishedStep(ctx: AutoCtx, runId: string): Promise<string | undefined> {
  try {
    const out = (await ctx.call?.("runs.steps", { runId, limit: 500 })) as {
      steps?: Array<{ step?: string; state?: string }>;
    } | null;
    return out?.steps?.find((s) => s.state !== "succeeded" && s.state !== "skipped")?.step;
  } catch {
    return undefined;
  }
}

/**
 * A loop or parallel step that is retried must not run again the lanes and iterations that succeeded: they may have sent. They move to the new Run, so it counts them as done and starts only what did not finish.
 * The old Run keeps its own step log; its list of children loses the ones that moved.
 */
async function carryFinishedChildren(
  ctx: AutoCtx,
  oldId: string,
  freshId: string,
  step: string | undefined,
): Promise<void> {
  if (!step || !ctx.call) return;
  for (const child of listChildLinks(ctx.db, oldId)) {
    if (child.scope?.containerNodeId !== step) continue;
    const got = (await ctx.call("runs.get", { runId: child.runId })) as { run?: { status?: string } } | null;
    if (got?.run?.status === "succeeded") saveRunLink(ctx.db, { ...child, parentRun: freshId });
  }
}

/**
 * A Run of an Automation retried or replayed through runs.*, as the Runs pages and the notification's Retry button do: it needs what automations.retry gives it, the link to the definition, and the event that
 * drives it. Without them the new Run sat queued for ever. A paused Automation ends the Run at once with the reason, so nothing waits in silence. automations.retry links the Run first, and then this does nothing.
 */
export async function adoptRun(
  ctx: AutoCtx,
  event: {
    name: string;
    /** who repeated it, and the Run whose step did, as the event says */
    actor?: string;
    runId?: string;
    payload: {
      runId?: string;
      newRunId?: string;
      fromStep?: string;
      kind?: string;
      parentRun?: string;
      definitionVersion?: number;
    };
  },
): Promise<string | undefined> {
  const p = event.payload;
  const replay = event.name === "run.started" && p.kind === "replay";
  if (event.name === "run.started" && !replay) return undefined;
  const fresh = replay ? p.runId : p.newRunId;
  const oldId = replay ? p.parentRun : p.runId;
  if (!fresh || !oldId || findRunLink(ctx.db, fresh)) return undefined;
  const old = findRunLink(ctx.db, oldId);
  if (!old) return undefined; // not a Run of an Automation
  const a = findAutomation(ctx.db, old.automationId);
  if (!a) return undefined;
  if (a.status === "paused" && !replay) {
    await ctx.call?.("runs.stop", { runId: fresh, reason: a.pausedReason ?? "This automation is paused." });
    return undefined;
  }
  const version = replay && p.definitionVersion === undefined ? a.version : old.version;
  if (!replay) await carryFinishedChildren(ctx, old.runId, fresh, p.fromStep);
  linkAgain(ctx, a, old, fresh, { version, test: replay ? true : old.test, by: { actor: event.actor, runId: event.runId } });
  return fresh;
}

/** A live rerun repeats outward steps. It is not a sandbox replay, so a missing confirmation does not start a run. */
export async function replay(ctx: AutoCtx, input: In): Promise<unknown> {
  if (input.confirm !== true)
    raise(ctx, "validation.precondition_failed", "A live rerun needs confirmation.", { reason: "needs_confirm" });
  const a = getAutomation(ctx, input.automationId);
  const old = findRunLink(ctx.db, input.runId);
  if (!old || old.automationId !== a.id)
    raise(ctx, "validation.precondition_failed", "That run does not belong to this automation.", {
      reason: "not_a_run_of_this",
    });
  usable(ctx, a);
  const version = input.version === "current" ? a.version : old.version;
  // started again for the Automation's person: the record as that person may see it now (a Run made before the trigger was cut keeps what it was given)
  const replayPayload = await payloadAsSeen(ctx, a.runsAs ?? a.ownerId, old.payload);
  if (replayPayload === null)
    raise(
      ctx,
      "validation.precondition_failed",
      "That run cannot be repeated: its record is not there for you any more.",
      {
        reason: "no_event",
      },
    );
  const runId = await startRun(ctx, a, {
    trigger: old.trigger,
    payload: replayPayload,
    test: old.test,
    depth: old.depth,
    origin: old.origin,
    eventId: old.eventId,
    version,
    parentRun: old.runId,
    key: `replay:${old.runId}:${input.version}:${ctx.now()}:${rand()}`,
    chosenBy: old.chosenBy ?? chooser(ctx, true),
  });
  return { runId };
}

const ACTIVE_RUN = ["queued", "running", "waiting"] as const;

function childRunIds(db: AutoCtx["db"], root: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([root]);
  const walk = (id: string): void => {
    for (const child of listChildLinks(db, id)) {
      if (seen.has(child.runId)) continue;
      seen.add(child.runId);
      out.push(child.runId);
      walk(child.runId);
    }
  };
  walk(root);
  return out;
}

/** Parents before children, so a child finishing cannot wake a parent this stop is about to end. */
function runsToStop(db: AutoCtx["db"], roots: readonly string[], active: ReadonlySet<string>): string[] {
  const rootSet = new Set(roots);
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    if (rootSet.has(id) || active.has(id)) out.push(id);
    for (const child of listChildLinks(db, id)) visit(child.runId);
  };
  const linked = new Set<string>();
  for (const id of roots) for (const childId of childRunIds(db, id)) linked.add(childId);
  const tops = roots.filter((id) => !linked.has(id));
  for (const id of tops.length ? tops : roots) visit(id);
  for (const id of roots) visit(id);
  return out;
}

function runAlreadyFinished(e: unknown): boolean {
  const err = (e as { error?: { code?: string; details?: { reason?: unknown } } } | null)?.error;
  return err?.code === "validation.precondition_failed" && err.details?.reason === "run_finished";
}

export async function stop(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId);
  if (!ctx.call) raise(ctx, "internal.unavailable", "Runs are not available right now.");
  const listed = (await ctx.call("runs.list", {
    scope: "subject",
    subject: { type: "automation", id: a.id },
    statuses: [...ACTIVE_RUN],
    limit: 500,
  })) as { runs?: { id: string }[] } | null;
  const active = new Set((listed?.runs ?? []).map((x) => x.id));
  let roots: string[];
  if (input.runId) {
    if (findRunLink(ctx.db, input.runId)?.automationId !== a.id)
      raise(ctx, "validation.precondition_failed", "That run does not belong to this automation.", {
        reason: "not_a_run_of_this",
      });
    roots = [input.runId];
  } else roots = [...active];
  // Unfinished children stop with the parent. A child that already finished is not asked again.
  const ids = runsToStop(ctx.db, roots, active);
  let stopped = 0;
  for (const id of ids) {
    try {
      await ctx.call("runs.stop", { runId: id, reason: "Stopped from the automation" });
      stopped += 1;
    } catch (e) {
      if (!runAlreadyFinished(e)) throw e;
    }
  }
  const pause = input.pause === true || (input.runId === undefined && input.pause !== false);
  if (pause && a.status !== "paused") {
    a.status = "paused";
    a.pausedReason = `Stopped by ${ctx.principal.id}`;
    touch(ctx, a);
    emitAuto(ctx, "automation.disabled", a.id, { reason: a.pausedReason });
  }
  return { stopped };
}

// ---- fire: a matched trigger event starts a Run ----

export interface Firing {
  trigger: string;
  eventId?: string | undefined;
  payload: unknown;
  origin?: string | undefined;
  depth: number;
  key: string;
  chosenBy?: ChosenBy | undefined;
}

/** The guards between a matched event and a Run: paused, self-trigger, chain depth. Returns the reason an event is dropped, or null. */
export function dropReason(
  a: Automation,
  t: TriggerRef | undefined,
  f: Pick<Firing, "origin" | "depth">,
  policy: Policy,
): DropReason | null {
  if (a.status !== "on") return "paused";
  if (!t) return "filter_error";
  const allowed = a.definition.allowSelfTrigger === true || TRIGGERS.get(t.key)?.allowSelfTrigger === true;
  if (setOffByItself(f.origin, a.id) && !allowed) return "self_trigger";
  if (f.depth >= policy.maxChainDepth) return "depth_limit";
  return null;
}

function dropped(
  ctx: AutoCtx,
  a: Automation,
  reason: DropReason,
  eventId: string | undefined,
): { dropped: DropReason } {
  if (eventId) emitAuto(ctx, "automation.trigger_dropped", a.id, { eventId, reason });
  return { dropped: reason };
}

export async function fireOne(
  ctx: AutoCtx,
  a: Automation,
  f: Firing,
): Promise<{ runId: string } | { dropped: DropReason }> {
  const t = a.definition.triggers.find((x) => x.key === f.trigger);
  const why = dropReason(a, t, f, readPolicy(ctx.db));
  if (why) return dropped(ctx, a, why, f.eventId);
  if (await skipForLicense(ctx, a.ownerId)) return { dropped: "paused" };
  const runId = await startRun(ctx, a, {
    trigger: f.trigger,
    payload: f.payload,
    test: false,
    depth: f.depth,
    origin: f.origin,
    eventId: f.eventId,
    key: f.key,
    chosenBy: f.chosenBy,
  });
  return { runId };
}

/**
 * The inbound webhook (POST /hooks/automation/<id>/<secret>): the host route has read the body and rate-limited the source, and asks here.
 * Answers null for every refusal (unknown, deleted, turned off, no webhook trigger, a Personal Space, a wrong or rotated secret) so a caller learns nothing about which it was.
 * The body is the trigger data. The same Idempotency-Key starts one Run.
 */
export async function acceptHook(
  ctx: AutoCtx,
  input: { automationId?: unknown; secret?: unknown; payload?: unknown; idempotencyKey?: unknown },
): Promise<{ accepted: true; runId?: string } | null> {
  const id = typeof input.automationId === "string" ? input.automationId : "";
  const secret = typeof input.secret === "string" ? input.secret : "";
  if (!/^aut_[a-z0-9]+$/.test(id) || secret === "") return null;
  const found = findAutomation(ctx.db, id);
  if (!found) return null;
  const match = webhookSecretMatches(ctx, id, secret);
  if (!match) return null;
  if (
    found.status !== "on" ||
    !found.definition.triggers.some((t) => t.key === "webhook") ||
    readPolicy(ctx.db).personalSpace
  )
    return null;
  const given =
    typeof input.idempotencyKey === "string" && input.idempotencyKey !== "" && input.idempotencyKey.length <= 200
      ? input.idempotencyKey
      : "";
  const fired = await fireOne(ctx, found, {
    trigger: "webhook",
    payload: input.payload ?? null,
    depth: 0,
    eventId: given ? `hook:${given}` : undefined,
    key: `hook:${id}:${given || `${ctx.now()}-${rand()}${rand()}`}`,
  });
  return "runId" in fired ? { accepted: true, runId: fired.runId } : { accepted: true };
}

export async function fire(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId);
  onlyAsOwner(ctx, a);
  if (!TRIGGERS.has(input.trigger)) raise(ctx, "validation.bad_input", `There is no trigger called ${input.trigger}.`);
  if (!a.definition.triggers.some((x) => x.key === input.trigger))
    raise(ctx, "validation.precondition_failed", "This automation does not use that trigger.", {
      reason: "no_such_trigger",
      trigger: input.trigger,
    });
  const r = await fireOne(ctx, a, {
    trigger: input.trigger,
    eventId: input.eventId,
    payload: input.payload,
    origin: input.origin,
    depth: input.depth,
    key: `fire:${a.id}:${input.eventId ?? input.idempotencyKey}`,
    chosenBy: chooser(ctx, true),
  });
  return r;
}

// ---- the consumer: events in, Runs out ----

export interface LoggedEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  origin?: string;
  depth?: number;
  /** written by an importer or sync backfill */ imported?: boolean;
  /** the person who caused it has no standing in the Space (a guest) */
  outsider?: boolean;
  /** the agent that chose what the change holds */
  chosenBy?: ChosenBy;
  /** `type/id` of what the event is about, and the trace it belongs to */
  subject?: string;
  traceId?: string;
  /** a person did it themselves: no agent, no Run, not the server */
  byHand?: boolean;
  /** the Automation whose Run started it */
  ranBy?: string;
  /** an agent did it, in a chat that this Automation's Run began */
  agentFor?: string;
  /** what the agent behind it works for: its chat, the ones that work came from, and their tasks and goals, as "type/id" */
  workOf?: string[] | undefined;
}

function recordOp(type: string): "created" | "updated" | "deleted" | undefined {
  return type === "record.created"
    ? "created"
    : type === "record.updated"
      ? "updated"
      : type === "record.deleted"
        ? "deleted"
        : undefined;
}

/** The payload a trigger gives the Run ($trigger): record changes are reshaped, everything else passes through. */
export function triggerPayload(key: string, ev: LoggedEvent): unknown {
  if (key === "happening") return newsPayload(ev);
  if (key !== "record_change") return ev.payload;
  const p = ev.payload as {
    recordId?: string;
    type?: string;
    fields?: Record<string, unknown>;
    prev?: Record<string, unknown>;
    version?: number;
  };
  const op = recordOp(ev.type);
  const fields = p.fields ?? p.prev ?? {};
  return clean({
    record: withoutSealed(fields),
    recordId: p.recordId,
    type: p.type,
    op,
    fields: Object.keys(p.fields ?? p.prev ?? {}),
    changed: op === "updated" ? withoutSealed(p.fields) : undefined,
    version: p.version,
  });
}

/** One thing a trigger's filter looked at on an event, and whether the event passed it. */
export interface MatchCheck {
  ok: boolean;
  /** type, op and fields are the record filter's own keys; where is one of its field values; value is one key of any other trigger's filter */
  key: "type" | "op" | "fields" | "where" | "value";
  field?: string;
  want?: unknown;
  got?: unknown;
}
export interface MatchResult {
  /** the trigger listens for this kind of event at all */ listens: boolean;
  ok: boolean;
  /** the filter itself is broken */ error?: true;
  /** what was looked at, in the order it was looked at; the last one is the one that stopped it when `ok` is false */
  checks: MatchCheck[];
}

/**
 * Why a trigger reference does or does not match an event: every part of the filter that was looked at, in order, ending at the first that did not hold. `matches` below is this, as one word, so the
 * consumer that starts Runs and the page that says why one did not start can never disagree.
 */
export function explainMatch(ref: TriggerRef, ev: LoggedEvent): MatchResult {
  const def = TRIGGERS.get(ref.key);
  if (!def) return { listens: false, ok: false, checks: [] };
  const src = def.source as { event?: string; events?: string[] };
  const names = src.events ?? (src.event ? [src.event] : []);
  if (!names.includes(ev.type)) return { listens: false, ok: false, checks: [] };
  if (ref.key === "happening") return explainNews(ref, ev);
  if (ref.filter === undefined || ref.filter === null) return { listens: true, ok: true, checks: [] };
  const checks: MatchCheck[] = [];
  const broken: MatchResult = { listens: true, ok: false, error: true, checks };
  if (typeof ref.filter !== "object" || Array.isArray(ref.filter)) return broken;
  const f = ref.filter as Record<string, unknown>;
  const no = (c: Omit<MatchCheck, "ok">): MatchResult => {
    checks.push({ ...c, ok: false });
    return { listens: true, ok: false, checks };
  };
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  if (ref.key === "record_change") {
    const p = ev.payload as { type?: string; fields?: Record<string, unknown>; prev?: Record<string, unknown> };
    if (f.type !== undefined) {
      if (f.type !== p.type) return no({ key: "type", want: f.type, got: p.type });
      checks.push({ ok: true, key: "type", want: f.type });
    }
    if (f.op !== undefined) {
      const op = recordOp(ev.type);
      if (f.op !== op) return no({ key: "op", want: f.op, got: op });
      checks.push({ ok: true, key: "op", want: f.op });
    }
    // a save carries every field it sent, changed or not: only a value that is now different counts as a change
    const update = ev.type === "record.updated";
    const moved = (k: string): boolean => !update || !same(p.prev?.[k] ?? null, p.fields?.[k] ?? null);
    if (f.fields !== undefined) {
      if (!Array.isArray(f.fields)) return broken;
      // an update must touch one of the fields; a new record must set one; a delete has no field to look at
      const touched = Object.keys(p.fields ?? {}).filter(moved);
      if (ev.type !== "record.deleted" && !f.fields.some((x) => touched.includes(String(x))))
        return no({ key: "fields", want: f.fields, got: touched });
      checks.push({ ok: true, key: "fields", want: f.fields, got: touched });
    }
    if (f.where !== undefined) {
      if (f.where === null || typeof f.where !== "object" || Array.isArray(f.where)) return broken;
      const have: Record<string, unknown> = { ...(p.prev ?? {}), ...(p.fields ?? {}) };
      const wanted = Object.entries(f.where as Record<string, unknown>);
      for (const [k, v] of wanted) {
        if (!same(have[k], v)) return no({ key: "where", field: k, want: v, got: have[k] });
        checks.push({ ok: true, key: "where", field: k, want: v });
      }
      // with no named fields the values are what starts it, all together: true already before this save is not becoming true
      const last = wanted.at(-1);
      if (update && f.fields === undefined && last && wanted.every(([k, v]) => same(moved(k) ? p.prev?.[k] : have[k], v))) {
        checks.pop();
        return no({ key: "where", field: last[0], want: last[1], got: have[last[0]] });
      }
    }
    return { listens: true, ok: true, checks };
  }
  for (const [k, v] of Object.entries(f)) {
    if (!same(ev.payload[k], v)) return no({ key: "value", field: k, want: v, got: ev.payload[k] });
    checks.push({ ok: true, key: "value", field: k, want: v });
  }
  return { listens: true, ok: true, checks };
}

/** Does this trigger reference match this event? The filter narrows a record change by type, operation, changed field and values. A broken filter is reported, not guessed. */
export function matches(ref: TriggerRef, ev: LoggedEvent): boolean | "filter_error" {
  const r = explainMatch(ref, ev);
  return r.error ? "filter_error" : r.listens && r.ok;
}

// A bulk import or a runaway chain must not start thousands of Runs: past BURST_LIMIT event starts of one Flow in BURST_WINDOW_MS the Flow is paused, and its owner gets a Needs you note saying so and how to go on.
export const BURST_LIMIT = 100;
export const BURST_WINDOW_MS = 60_000;
const STARTS = new Map<string, number[]>();
/** Count this start for the Automation; true once it is past the limit. */
export function overBurst(automationId: string, now: number): boolean {
  const recent = (STARTS.get(automationId) ?? []).filter((t) => now - t < BURST_WINDOW_MS);
  recent.push(now);
  STARTS.set(automationId, recent);
  return recent.length > BURST_LIMIT;
}
export const resetBursts = (): void => STARTS.clear();

async function pauseForBurst(ctx: AutoCtx, a: Automation): Promise<void> {
  if (a.status !== "on") return;
  a.status = "paused";
  a.pausedReason = `Paused: more than ${BURST_LIMIT} starts in a minute, as a bulk import would cause. Check it, then turn it back on.`;
  touch(ctx, a);
  emitAuto(ctx, "automation.disabled", a.id, { reason: a.pausedReason });
  if (!ctx.call) return;
  try {
    await ctx.call("tasks.create", {
      kind: "unblock",
      title: `${await nameTold(ctx, a, ONE)} was paused`,
      summary: a.pausedReason,
      why: "Too many things started it at once, so it stopped before starting thousands of Runs.",
      assigned: { kind: "person", id: a.ownerId },
      source: { kind: "manual", id: `flow:${a.id}` },
      idempotencyKey: `flow-burst:${a.id}:${ctx.now()}`,
    });
  } catch {
    /* the pause stands and shows on the Flow even if the note could not be made */
  }
}

/** One event from the log: start a Run of every enabled Automation it triggers. Importers and sync backfill are skipped unless the Space turned that on. */
/**
 * A payload kept with a Run (the trigger of a past Run, shown by `test_events`, started again by a test or a replay) as a person may see it now: the record's values are cut to what their grants allow today, and a
 * record they may not see (any longer) is not offered at all (null). Runs made before the trigger was cut keep what they were given, so this is what keeps those old values from being shown again.
 */
async function payloadAsSeen(ctx: AutoCtx, person: string, payload: unknown): Promise<unknown | null> {
  const p = payload as {
    recordId?: unknown;
    type?: unknown;
    record?: unknown;
    changed?: unknown;
    fields?: unknown;
  } | null;
  // news: the thing it is about must still be open to this person
  if (isNews(p)) return maySeeNews(ctx, person, p.event, p) ? payload : null;
  if (
    !ctx.recordFieldGate ||
    p === null ||
    typeof p !== "object" ||
    typeof p.recordId !== "string" ||
    typeof p.type !== "string"
  )
    return payload;
  const got = await ctx.recordFieldGate(person, p.type, p.recordId).catch(() => null);
  const gate = got === "later" ? null : got; // shown now: when in doubt, not offered
  if (gate === null) return null;
  const obj = (v: unknown): unknown =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([f]) => gate(f)))
      : v;
  return {
    ...(payload as Record<string, unknown>),
    ...("record" in p ? { record: obj(p.record) } : {}),
    ...("changed" in p ? { changed: obj(p.changed) } : {}),
    ...(Array.isArray(p.fields) ? { fields: p.fields.filter((f) => typeof f === "string" && gate(f)) } : {}),
  };
}

/** The access snapshot does not know this record yet: the event is tried again by the consumer (a record is in the store a moment before its access entry is folded), never skipped as "not visible". */
class RecordNotKnownYet extends Error {
  constructor() {
    super("The access to a record is not known yet; the event is tried again.");
  }
}

/**
 * What a record's event is to one Automation: the event as its owner may see it. An Automation runs for a person (its owner, or whom it runs as) and receives the record in its trigger; that person
 * sees only the fields their grants let them see, so the filter, the trigger payload and every step read only those (a step could otherwise write a hidden value where the person can read it, and a filter on
 * a hidden field would tell them its value). A record the person may not see at all starts nothing, and nothing says that it exists: a deletion too (it is judged on the kept row of the trashed record, so a
 * person never learns of the deletion of something they could not see). A record the access snapshot does not know yet is not "not visible": the host waits a bounded while for it and then answers "later",
 * and the event is tried again by the consumer. An Automation made by an agent or a service runs as the person it acts for (a Space Automation as its owner). The host's field rule answers
 * (ctx.recordFieldGate); a hand-built ctx without it keeps the event whole.
 */
async function eventForOwner(
  ctx: AutoCtx,
  a: Automation,
  ev: LoggedEvent,
  gates: Map<string, ((field: string) => boolean) | null | "later">,
): Promise<LoggedEvent | null> {
  const op = recordOp(ev.type);
  const p = ev.payload as { recordId?: unknown; type?: unknown; fields?: unknown; prev?: unknown };
  if (op === undefined || !ctx.recordFieldGate || typeof p.recordId !== "string" || typeof p.type !== "string")
    return ev;
  const person = a.runsAs ?? a.ownerId;
  const key = `${person}\u0000${p.type}\u0000${p.recordId}`;
  let gate = gates.get(key);
  if (gate === undefined) {
    gate = await ctx.recordFieldGate(person, p.type, p.recordId, { deleted: op === "deleted" }).catch(() => null);
    gates.set(key, gate);
  }
  if (gate === "later") throw new RecordNotKnownYet();
  if (gate === null) return null;
  const keep = gate;
  const cut = (v: unknown): unknown =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([f]) => keep(f)))
      : v;
  return {
    ...ev,
    payload: {
      ...ev.payload,
      ...("fields" in p ? { fields: cut(p.fields) } : {}),
      ...("prev" in p ? { prev: cut(p.prev) } : {}),
    },
  };
}

export async function consumeEvent(
  ctx: AutoCtx,
  ev: LoggedEvent,
): Promise<{ automationId: string; result: { runId: string } | { dropped: DropReason } }[]> {
  const policy = readPolicy(ctx.db);
  const out: { automationId: string; result: { runId: string } | { dropped: DropReason } }[] = [];
  if (ev.imported && !policy.runOnImport) return out;
  // a write that says it is quiet (a system move, such as a Journey migration) starts nothing, whatever listens for it
  if ((ev.payload as { quiet?: unknown } | undefined)?.quiet === true) return out;
  // a draft or an Automation that is off is not listening; a paused one is, so each event it ignores is reported
  const gates = new Map<string, ((field: string) => boolean) | null | "later">();
  const listening = allAutomations(ctx.db, "status IN ('on', 'paused')");
  // The event as each Automation's person may see it is worked out for ALL of them before any Run starts: it is the one step that can ask for a retry (a record the access does not know yet), and a retry
  // must find nothing half done. A record they may not see starts nothing (and is not reported: that would say it exists).
  const views = new Map<string, LoggedEvent | null>();
  // the same, with the fields this save did not write: only the filter looks at it, the Run gets the event
  const filtered = new Map<string, LoggedEvent | null>();
  let record: Promise<unknown> | undefined;
  const read = (type: string, recordId: string): Promise<unknown> =>
    (record ??= ctx.call!("records.get", { type, recordId }).catch(() => null));
  for (const a of listening) {
    if (!a.definition.triggers.some((t) => t.key === "record_change")) continue;
    views.set(a.id, await eventForOwner(ctx, a, ev, gates));
    const full = await whole(ctx, ev, conditionKeys(a.definition.triggers), read);
    filtered.set(a.id, await eventForOwner(ctx, a, full, gates));
  }
  if (listening.some((a) => a.definition.triggers.some((t) => t.key === "happening"))) noteTouched(ctx, ev, ev.ranBy ?? ev.agentFor);
  for (const a of listening) {
    const seen = views.has(a.id) ? views.get(a.id)! : ev;
    for (const ref of a.definition.triggers) {
      if (seen === null && ref.key !== "happening") continue;
      const m = matches(ref, ref.key === "record_change" ? (filtered.get(a.id) ?? seen) : ev);
      if (m === false) continue;
      // news about something its person may not open starts nothing, and nothing says that it happened
      if (ref.key === "happening" && !maySeeNews(ctx, a.runsAs ?? a.ownerId, ev.type, ev.payload)) continue;
      if (m === "filter_error") {
        out.push({ automationId: a.id, result: dropped(ctx, a, "filter_error", ev.id) });
        continue;
      }
      // not run: caused by a guest. An Automation runs under its own standing, which reaches what its owner's does; a person with no standing in the Space does not start one by posting a message, changing a
      // record, a sheet row or a Journey stage (an opt-in on the trigger, set by the Automation's owner, would be one more condition here). Their words are never instructions to a step.
      if (ev.outsider === true) {
        out.push({ automationId: a.id, result: dropped(ctx, a, "outsider", ev.id) });
        continue;
      }
      const chain = ref.key === "happening" ? ownDoing(ctx, a, ev, ev.ranBy) : (ev.depth ?? 0);
      if (typeof chain === "string") {
        out.push({ automationId: a.id, result: dropped(ctx, a, chain, ev.id) });
        continue;
      }
      if (a.status === "on" && overBurst(a.id, ctx.now())) {
        await pauseForBurst(ctx, a);
        out.push({ automationId: a.id, result: dropped(ctx, a, "paused", ev.id) });
        continue;
      }
      const f: Firing = {
        trigger: ref.key,
        eventId: ev.id,
        payload: triggerPayload(ref.key, ref.key === "record_change" ? seen! : ev),
        origin: ev.origin,
        depth: chain,
        key: `fire:${a.id}:${ev.id}:${ref.key}`,
        chosenBy: ev.chosenBy,
      };
      out.push({ automationId: a.id, result: await fireOne(ctx, a, f) });
    }
  }
  return out;
}
