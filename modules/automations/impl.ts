import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// Automations module (lane L6). The host loads these handlers once the manifest status is live (ARCH 12.4).
// `consumeEvent` is the trigger consumer the host runs for every event; `loadRunPlan` is what the executor reads for a Run of an Automation.
import { askAboutUtc, keepTheirAnswer, moveToTheirClock, withdrawStaleAsk } from "./zone-ask.ts";
import { onRunEnded } from "./handlers/trouble.ts";
import type { RunEnded } from "./handlers/trouble.ts";
import { setDocumentNetwork } from "./document-network.ts";
import { handlers } from "./handlers/index.ts";
import { setHttpStepHost } from "./handlers/http-step.ts";
import { setConnectorReadSender } from "./handlers/try-read.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import { chooseScheduleRecovery, runDueSchedules, SCHEDULE_EVERY_MS } from "./schedule/live.ts";
import type { ChoiceLimits, ScheduleChoiceKey } from "./schedule/schedule.ts";
import { registry } from "../../generated/registry.ts";

export { handlers };
/** The Gate's condition for automations.try_read (host/src/daemon/gate-hook.ts): the host a test read would send a key to, and whether a person approved that host for the item. */
export { keyHostApproved } from "./key-hosts.ts";
import { setKeyChangeableBy, setKeyRefResolver, setKeyUsableBy, setPublicBase } from "./key-ref-port.ts";
import { backfillStepHosts, repairKeyHosts } from "./key-steps.ts";

export const hostSeams = {
  setDocumentNetwork,
  setConnectorReadSender,
  setHttpStepHost,
  setKeyRefResolver,
  setKeyUsableBy,
  setKeyChangeableBy,
  setPublicBase,
};
export { accessDiff, askChecks, canView, structuralIssues, validateDefinition, webhookSecretMatches } from "./handlers/defs.ts";
import { acceptHook, adoptRun, atWork, consumeEvent, loadRunPlan, setOffBy, startRun } from "./handlers/triggers.ts";
import { causedBy, SERVER_ORIGIN } from "../../lib/run-origin.ts";
export {
  consumeEvent,
  dropReason,
  fireOne,
  loadRunPlan,
  matches,
  startRun,
  triggerPayload,
} from "./handlers/triggers.ts";
import { isCompanyKeyName } from "../../lib/company-keys.ts";
import { recordSavedItem } from "./offer-store.ts";
import type { OfferDb } from "./offer-store.ts";
import { backfillGrants } from "./grants.ts";
import { handOn } from "./handed-on.ts";
import { tellNewOwners } from "./handed-task.ts";
import { titlesTold } from "./name-told.ts";
import { closeLicenseItems } from "../../lib/license-skip.ts";
import { tick as watchesTick } from "./handlers/watches.ts";
import {
  findAutomation,
  findRunLink,
  isChecked,
  listChildLinks,
  listScopedChildren,
  saveRunLink,
  syncPolicy,
} from "./projections.ts";
import { agentChoices } from "./authors.ts";
import { savedWords, messageStepWords } from "./step-word.ts";
import { typedBy } from "./typed-by.ts";
import type { AutoCtx, ChosenBy, RunScope } from "./projections.ts";
import { keptWork, noteWork, offerSkill } from "./repeats.ts";

/**
 * Host calls for the removal wizard (members.owned, host/src/seams/people.ts): what a person owns here and what happens to it. The host runs them with this module's ctx, so no other module reads these tables.
 * `owned_by` answers { <kind>: { count, sample } }; `reassign_owned` applies one wizard action to one kind and answers how many things it touched.
 */
type Row = Record<string, unknown>;
const rows = (ctx: Ctx, sql: string, ...a: unknown[]): Row[] => tryAll(ctx.db, sql, ...a);
const kept = (r: Row[], type: string, title: string) => ({
  count: r.length,
  sample: r.slice(0, 5).map((x) => ({ type, id: String(x["id"]), title: String(x[title] ?? x["id"]) })),
  ids: r.slice(0, 500).map((x) => String(x["id"])),
});
const CONNECTOR_KINDS: ReadonlySet<string> = new Set(["api_key", "env", "login", "other"]);
/** Every event name an Automation trigger can listen for: the events the trigger catalogue names as the source of a trigger. */
const TRIGGER_EVENTS: readonly string[] = [
  ...new Set(
    registry.triggers.flatMap((t) => {
      const src = t.source as { event?: string; events?: string[] } | undefined;
      return src?.events ?? (src?.event ? [src.event] : []);
    }),
  ),
];

/** What always comes in by the server: a mail, a text, a form, a check, a meeting's words. Anything else the server made in answer to something can have an agent behind it, so the Run it starts says so. */
const COMES_IN = /^(mail|sms|form|github|meeting)\./;

export const consumers = {
  /** A person's time zone became known: what of theirs still runs on UTC is asked about. */
  "automations.zone_known": {
    on: ["settings.changed"],
    run: (ctx: Ctx, event: { payload: Record<string, unknown> }) => askAboutUtc(ctx as unknown as AutoCtx, event.payload),
  },
  /** Move was pressed on that question. Keep ends the task as not approved, and nothing changes. */
  "automations.zone_move": {
    on: ["task.completed"],
    run: (ctx: Ctx, event: { payload: Record<string, unknown> }) => moveToTheirClock(ctx as unknown as AutoCtx, event.payload),
  },
  /** Keep was pressed, or the card was closed another way: there is nothing left to take back. */
  "automations.zone_keep": {
    on: ["task.transitioned"],
    run: (ctx: Ctx, event: { payload: Record<string, unknown> }) => keepTheirAnswer(ctx as unknown as AutoCtx, event.payload),
  },
  /** Changed or gone before the answer: the question is taken back. */
  "automations.zone_ask_stale": {
    on: ["automation.updated", "automation.deleted"],
    run: (ctx: Ctx, event: { payload: Record<string, unknown> }) => withdrawStaleAsk(ctx as unknown as AutoCtx, event.payload),
  },
  /** The Space's automations.* settings, copied here from settings.changed: a module reads only its own tables. */
  "automations.settings_sync": {
    on: ["settings.changed"],
    async run(ctx: AutoCtx, event: { payload: Record<string, unknown> }): Promise<string[]> {
      return syncPolicy(ctx.db, event.payload) ? [String(event.payload["key"])] : [];
    },
  },
  /**
   * Events in, Runs out: the host runs this once per event a trigger listens for, after it is committed. An event a Run's own step made carries that Run's id, and from it the Automation and the chain depth
   * (the Run's depth plus one), so an Automation that makes the record it listens for is dropped as a self-trigger and a chain of them stops at the depth limit.
   */
  "automations.triggers": {
    on: TRIGGER_EVENTS,
    async run(
      ctx: Ctx,
      event: {
        id: string;
        name: string;
        payload: Record<string, unknown>;
        subject?: string;
        actor?: string;
        traceId?: string;
        runId?: string;
        outsider?: boolean;
        byServer?: true;
        byAgent?: ChosenBy;
        agentFor?: string;
        workOf?: string[];
      },
    ): Promise<void> {
      const parent = event.runId ? loadRunPlan(ctx as unknown as AutoCtx, event.runId) : undefined;
      // an agent made the change, or a step of a Run an agent filled in or wrote did
      const chosenBy = event.byAgent ?? (parent && setOffBy(ctx.db, parent));
      await consumeEvent(ctx as unknown as AutoCtx, {
        id: event.id,
        type: event.name,
        payload: event.payload,
        ...(event.outsider === true ? { outsider: true } : {}),
        ...(chosenBy ? { chosenBy } : {}),
        ...(event.subject ? { subject: event.subject } : {}),
        ...(event.traceId ? { traceId: event.traceId } : {}),
        ...(event.agentFor ? { agentFor: event.agentFor } : {}),
        ...(event.workOf ? { workOf: event.workOf } : {}),
        ...(!event.runId && !event.byAgent && !event.byServer && event.actor?.startsWith("usr_") ? { byHand: true } : {}),
        ...(parent ? { ranBy: parent.link.automationId } : {}),
        ...(event.byServer && !parent && !COMES_IN.test(event.name) ? { origin: SERVER_ORIGIN } : {}),
        // A Journey starts its routines at 0, whoever started the Journey, so it counts as one step itself. Without it a routine came back to itself through a Journey, 36 times in 6 seconds
        ...(parent ? { origin: causedBy(parent.link.automationId, parent.byPerson, atWork(parent.link)), depth: (parent.link.depth ?? 0) + (parent.link.origin?.startsWith("journey:") ? 2 : 1) } : {}),
      });
    },
  },
  /** A Run of an automation ended: when one that is on fails for the first or the third time in a row, its keeper has something to say. */
  "automations.trouble": {
    on: ["run.failed", "run.succeeded"],
    run: (ctx: Ctx, event: RunEnded) => onRunEnded(ctx as unknown as AutoCtx, event),
  },
  /** The task about automations whose person left follows them: a line goes when its automation is on or deleted. */
  "automations.handed_on": {
    on: ["automation.enabled", "automation.deleted", "member.removed"],
    run: (ctx: Ctx) => tellNewOwners(ctx as unknown as AutoCtx),
  },
  /** A Run retried or replayed from the Runs pages joins its Automation, so it actually runs. */
  "automations.run_retried": {
    on: ["run.retried", "run.started"],
    run: (ctx: Ctx, event: Parameters<typeof adoptRun>[1]) => adoptRun(ctx as unknown as AutoCtx, event),
  },
  /** A person's request was finished: the third time the same work is done, the person is asked whether to keep it as a skill (repeats.ts). */
  "automations.repeats": {
    on: ["turn.completed"],
    async run(ctx: Ctx, event: { payload?: Record<string, unknown>; runId?: string }): Promise<void> {
      const offer = noteWork(ctx.db, ctx.now(), event);
      if (offer) await offerSkill(ctx as unknown as AutoCtx, offer);
    },
  },
  "automations.connector_offer": {
    on: ["vault.item_created"],
    run(ctx: Ctx, event: { payload?: Record<string, unknown>; actor?: string }): void {
      const payload = event.payload ?? {};
      const itemId = typeof payload["itemId"] === "string" ? payload["itemId"] : "";
      const name = typeof payload["name"] === "string" ? payload["name"] : "";
      if (itemId === "") return;
      // a card, a note, a code, an SSH key or an AI account is not an app to connect
      if (typeof payload["kind"] === "string" && !CONNECTOR_KINDS.has(payload["kind"])) return;
      // a company key (the Google delegation key, the sign-in apps' secrets) is for the server alone: no assistant may use it, so no setup for it can be finished
      if (isCompanyKeyName(name)) return;
      recordSavedItem(
        ctx.db as OfferDb,
        { itemId, name, fieldKeys: [] },
        ctx.now(),
        payload["scope"] === "mine" && typeof event.actor === "string" ? event.actor : "",
      );
    },
  },
};
export const periodic = {
  /** Finishes what a stop or a failure left unsaid (handed-task.ts). */
  "automations.handed_on_tell": {
    everyMs: SCHEDULE_EVERY_MS * 15,
    immediate: true,
    run: (ctx: Ctx) => tellNewOwners(ctx as unknown as AutoCtx),
  },
  // exact: a cron minute fires at its minute, not up to a minute later (the scheduler spreads the other jobs over the minute)
  "automations.schedule_tick": {
    everyMs: SCHEDULE_EVERY_MS,
    exact: true,
    run: (ctx: Ctx) => runDueSchedules(ctx as AutoCtx),
  },
  /** A license that is active again closes the item about the runs it stopped (lib/license-skip.ts). */
  "automations.license_close": {
    everyMs: 60_000,
    run: async (ctx: Ctx) => {
      const n = await closeLicenseItems(ctx as unknown as AutoCtx);
      return n > 0 ? [`${n} closed`] : [];
    },
  },
  "automations.watches_tick": { everyMs: 60_000, run: (ctx: Ctx) => watchesTick(ctx as unknown as AutoCtx) },
  "automations.grants_backfill": {
    everyMs: SCHEDULE_EVERY_MS,
    run: (ctx: Ctx) => backfillGrants(ctx as unknown as AutoCtx),
  },
  /** Once after the update: every key-bearing step's host is approved for its key, so nothing that worked before stops (key-steps.ts). */
  "automations.key_hosts_backfill": {
    everyMs: SCHEDULE_EVERY_MS,
    immediate: true,
    run: (ctx: Ctx) => backfillStepHosts(ctx as unknown as AutoCtx),
  },
  "automations.key_hosts_repair": {
    everyMs: SCHEDULE_EVERY_MS,
    immediate: true,
    run: (ctx: Ctx) => repairKeyHosts(ctx as unknown as AutoCtx),
  },
};
export const hostCalls = {
  /** Keep as skill was pressed (host/src/seams/repeat-skill.ts posts the request as that person). */
  "automations.repeat_yes": async (ctx: Ctx, i: { taskId: string; person: string }) => keptWork(ctx.db, i.taskId, i.person),
  /**
   * Delete for good (F77): its watchers go. An Automation whose steps name the agent is never silently broken: it is paused with "choose another agent" and listed on the confirm.
   */
  "automations.erase_agent": async (ctx: EraseCtx, i: EraseIn): Promise<Footprint> => {
    const found = tryAll(
      ctx.db,
      `SELECT id, name, version FROM automations_defs WHERE deleted_at IS NULL AND definition LIKE ?`,
      `%${i.agentId}%`,
    );
    const named: NonNullable<Footprint["named"]> = (await titlesTold(ctx as unknown as AutoCtx, found)).map(({ type, ...x }) => ({ kind: type, ...x }));
    const watches = eraseWhere(ctx.db, i.agentId, [["automations_watches", "agent_id"]], i.dry === true);
    if (i.dry === true) return { named, routines: watches };
    for (const a of named)
      tryRun(
        ctx.db,
        `UPDATE automations_defs SET status = 'paused', paused_reason = ?, updated_at = ? WHERE id = ?`,
        "Needs you: choose another agent",
        ctx.now(),
        a.id,
      );
    return { named, routines: watches };
  },
  /** The inbound webhook route asks this: does the URL belong to a live, turned-on automation, and if so start its Run. Null is the one answer to every refusal. */
  "automations.accept_hook": (ctx: Ctx, i: Parameters<typeof acceptHook>[1]) =>
    acceptHook(ctx as unknown as AutoCtx, i),
  /** What the executor needs for a Run of an Automation (P-L6_24): the pinned definition, what started it, who it acts as, the vault names it may use. Nothing when the Run is not an Automation's. */
  "automations.run_plan": (ctx: Ctx, i: { runId: string }) => {
    const p = loadRunPlan(ctx, i.runId);
    return p
      ? {
          link: p.link,
          definition: p.definition,
          vault: p.vault,
          byPerson: p.byPerson,
          ...(p.unkept ? { unkept: true } : {}),
          wrote: agentChoices(ctx.db, p.link, p.definition).steps,
          typedBy: typedBy(ctx.db, p.link, p.definition),
          words: messageStepWords(ctx.db, p.link, p.definition),
          ...(p.reads ? { reads: p.reads } : {}),
          checked: isChecked(ctx.db, p.link.automationId, p.link.version),
        }
      : null;
  },
  /** The saved words of a message step a person's work goes back to, for the check before a serious step (step-word.ts). */
  "automations.step_words": (ctx: Ctx, i: { root: string }) =>
    savedWords(i.root, ctx.principal.kind === "person" ? ctx.principal.id : undefined, (runId) => loadRunPlan(ctx, runId)),
  /** One lane or one loop iteration. Pins the parent's definition version. The same key returns the same Run. */
  "automations.spawn_child": async (
    ctx: Ctx,
    i: { parentRunId: string; key: string; scope: RunScope; hold?: boolean },
  ) => {
    const parent = loadRunPlan(ctx, i.parentRunId);
    if (!parent) return null;
    const a = findAutomation(ctx.db, parent.link.automationId);
    if (!a) return null;
    const runId = await startRun(ctx as unknown as AutoCtx, a, {
      trigger: parent.link.trigger,
      payload: parent.link.payload,
      test: parent.link.test,
      depth: parent.link.depth,
      origin: parent.link.origin,
      eventId: parent.link.eventId,
      version: parent.link.version,
      parentRun: parent.link.runId,
      key: i.key,
      principal: parent.link.principal,
      scope: i.scope,
      chosenBy: parent.link.chosenBy,
      hold: i.hold === true,
    });
    return { runId };
  },
  "automations.child_links": (ctx: Ctx, i: { parentRunId: string; containerNodeId?: string }) => {
    const links = listChildLinks(ctx.db, i.parentRunId).filter(
      (l) => !i.containerNodeId || l.scope?.containerNodeId === i.containerNodeId,
    );
    return links.map((l) => ({ runId: l.runId, parentRun: l.parentRun ?? null, scope: l.scope ?? null }));
  },
  "automations.child_index": (ctx: Ctx) =>
    listScopedChildren(ctx.db).map((l) => ({ runId: l.runId, parentRun: l.parentRun ?? null, scope: l.scope ?? null })),
  "automations.patch_scope": (ctx: Ctx, i: { runId: string; scope: RunScope }) => {
    const link = findRunLink(ctx.db, i.runId);
    if (!link) return { ok: false };
    saveRunLink(ctx.db, { ...link, scope: i.scope });
    return { ok: true };
  },
  "automations.owned_by": async (ctx: Ctx, i: { person: string }) => {
    const all = rows(ctx, `SELECT "id", "name", "version" FROM automations_defs WHERE "owner_id" = ? AND "deleted_at" IS NULL`, i.person);
    return { automations: { ...kept(all, "automation", "name"), sample: await titlesTold(ctx as unknown as AutoCtx, all.slice(0, 5)) } };
  },
  "automations.reassign_owned": (
    ctx: Ctx,
    i: { person: string; kind: string; action: string; to?: string; id?: string; held?: string; step?: "rest" | "row" },
  ): number => {
    if (i.kind !== "automations") return 0;
    const now = ctx.now();
    if (i.action === "reassign")
      return i.to && i.id && i.step ? handOn(ctx, { person: i.person, ...(i.held ? { held: i.held } : {}), to: i.to, id: i.id, step: i.step }) : 0;
    if (i.action === "pause")
      return tryRun(
        ctx.db,
        `UPDATE automations_defs SET "status" = 'paused', "paused_reason" = ?, "updated_at" = ? WHERE "owner_id" = ? AND "deleted_at" IS NULL AND "status" <> 'paused'`,
        "The owner was removed",
        now,
        i.person,
      );
    if (i.action === "delete")
      return tryRun(
        ctx.db,
        `UPDATE automations_defs SET "deleted_at" = ?, "updated_at" = ? WHERE "owner_id" = ? AND "deleted_at" IS NULL`,
        now,
        now,
        i.person,
      );
    return 0;
  },
  /** Apply one schedule recovery choice. The Needs You request points here. */
  "automations.schedule_choose": (
    ctx: Ctx,
    i: { automationId: string; choice: ScheduleChoiceKey; n?: number; limits?: ChoiceLimits },
  ) => chooseScheduleRecovery(ctx as AutoCtx, i),
};
