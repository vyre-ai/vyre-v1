// Journeys: design, start and stages (spec 2.12, 3.7; ARCH 7.7). A Journey is a record type with stages; a Journey record follows one subject record through them.
// DECISION (spec Appendix B, b3, Provisional): a stage advances when its required tasks are done; a designer moves a record by hand with a reason; a time limit breach reaches the owner's
// Needs you, then, when the same time has passed again, the escalation role.
// DECISION: the Start rule compiles to an Automation (record_change or the trigger that owns the event) whose one step is `start_journey`; Start enrols once because a subject can be in a
// Journey only once (a second start with another key is validation.duplicate; the same key returns the same record).
// DECISION: records stay on the version they started on; their stages are read from that version. Deleting a stage that records are in is refused until they move or migrate.
// DECISION: the Journey record's folder comes with the record type's Projects template; start makes the record and its channel.
import { oneAtATime, typeLeftBehind } from "./half-made.ts";
import { registry } from "../../../generated/registry.ts";
import {
  HOUR,
  allJourneys,
  allVersionStages,
  breachOf,
  byOrder,
  clean,
  countInFlight,
  emitJ,
  findBySubject,
  findByKey,
  findJourney,
  getJourney,
  getRecord,
  inFlight,
  listVersions,
  markDeleted,
  me,
  pipelineOfType,
  newId,
  out,
  page,
  allTaskLinks,
  findRecord,
  raise,
  recordTypeTaken,
  saveBreach,
  saveJourney,
  saveRecord,
  saveTaskLink,
  saveVersion,
  stagesOf,
  taskLinks,
} from "../projections.ts";
import type { Journey, JourneysCtx, JRecord, Stage, StartRule } from "../projections.ts";
import { ownKey } from "../../../lib/own-key.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TRIGGERS = registry.triggers;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// ---- design checks ----

function checkStages(ctx: JourneysCtx, stages: readonly Stage[]): void {
  if (stages.length === 0)
    raise(ctx, "validation.precondition_failed", "A Journey needs at least one stage.", { reason: "no_stages" });
  const keys = new Set<string>();
  const orders = new Set<number>();
  for (const s of stages) {
    if (keys.has(s.key))
      raise(ctx, "validation.precondition_failed", `Two stages share the key ${s.key}.`, {
        reason: "duplicate_stage",
        stage: s.key,
      });
    if (orders.has(s.order))
      raise(ctx, "validation.precondition_failed", `Two stages share the position ${s.order}.`, {
        reason: "duplicate_order",
        order: s.order,
      });
    keys.add(s.key);
    orders.add(s.order);
    for (const list of [s.fields, s.needToEnter, s.needToLeave]) {
      if (list !== undefined && (!Array.isArray(list) || list.some((k) => typeof k !== "string" || !k)))
        raise(ctx, "validation.precondition_failed", `The fields of the stage ${s.key} must be field keys.`, {
          reason: "bad_stage_fields",
          stage: s.key,
        });
    }
    const tk = new Set<string>();
    for (const t of s.tasks) {
      if (tk.has(t.key))
        raise(ctx, "validation.precondition_failed", `The stage ${s.key} has two tasks with the key ${t.key}.`, {
          reason: "duplicate_task",
          stage: s.key,
          task: t.key,
        });
      tk.add(t.key);
    }
  }
}
const defaultStages = (): Stage[] => [
  { key: "start", title: "Start", order: 0, exit: { requireTasks: false }, tasks: [], automations: [] },
  { key: "done", title: "Done", order: 1, exit: { requireTasks: false }, tasks: [], automations: [], final: true },
];

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "journey";

// ---- the start rule as an Automation ----

/** The trigger that owns a start event, and the filter it takes. A record event becomes a record change on the subject type. */
export function compileStartRule(
  j: Pick<Journey, "id" | "subjectType">,
  rule: StartRule,
): { trigger: string; filter?: unknown } | undefined {
  if (rule.event.startsWith("record.")) {
    const op = rule.event.slice("record.".length);
    if (op !== "created" && op !== "updated" && op !== "deleted") return undefined;
    return { trigger: "record_change", filter: clean({ type: j.subjectType, op, where: rule.filter }) };
  }
  const t = TRIGGERS.find((x) => {
    const s = x.source as { event?: string; events?: string[] };
    return s.event === rule.event || (s.events ?? []).includes(rule.event);
  });
  return t
    ? { trigger: t.key, ...(rule.filter !== undefined && rule.filter !== null ? { filter: rule.filter } : {}) }
    : undefined;
}

/** Keep the Automation behind the Start rule in step with the rule: make it, change it, turn it off. Returns its id. */
async function syncStartRule(ctx: JourneysCtx, j: Journey): Promise<string | undefined> {
  const rule = j.startRule;
  if (!rule) {
    if (j.startAutomationId && ctx.call)
      await ctx.call("automations.set_enabled", { automationId: j.startAutomationId, enabled: false });
    return j.startAutomationId;
  }
  const compiled = compileStartRule(j, rule);
  if (!compiled)
    raise(ctx, "validation.precondition_failed", `Nothing triggers on ${rule.event}.`, {
      reason: "bad_start_event",
      event: rule.event,
    });
  if (!ctx.call) raise(ctx, "internal.unavailable", "Automations are not available right now.");
  const definition = {
    triggers: [clean({ key: compiled.trigger, filter: compiled.filter })],
    nodes: [
      {
        id: "start",
        key: "start_journey",
        title: `Start ${j.name}`,
        input: { journeyId: j.id, subjectRecordId: "{{ trigger.recordId }}" },
      },
    ],
  };
  let id = j.startAutomationId;
  if (id) await ctx.call("automations.update", { automationId: id, definition });
  else {
    const made = (await ctx.call("automations.create", {
      name: `Start ${j.name}`,
      definition,
      idempotencyKey: `jrn-start:${j.id}:${j.version}`,
    })) as { automation?: { id?: string } };
    id = made?.automation?.id;
  }
  if (id) await ctx.call("automations.set_enabled", { automationId: id, enabled: rule.enabled });
  return id;
}

// ---- reads ----

export async function list(ctx: JourneysCtx, input: In): Promise<unknown> {
  const rows = allJourneys(ctx.db);
  const p = page(rows, input.cursor, input.limit);
  const journeys = p.rows.map((j) => ({
    id: j.id,
    name: j.name,
    subjectType: j.subjectType,
    recordType: j.recordType,
    version: j.version,
    stages: j.stages.length,
    inFlight: countInFlight(ctx.db, j.id),
    mode: j.mode ?? "subject",
    ...(j.variables ? { variables: j.variables } : {}),
    ...(j.migrateNote ? { migrateNote: j.migrateNote } : {}),
    updatedAt: j.updatedAt,
  }));
  return clean({ journeys, next: p.next, total: p.total });
}
export async function get(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  return { journey: out(j, countInFlight(ctx.db, j.id)) };
}
export async function versions(ctx: JourneysCtx, input: In): Promise<unknown> {
  return { versions: listVersions(ctx.db, getJourney(ctx, input.journeyId).id) };
}

// ---- create and design ----

/** The record type a Journey follows its subject with. The status field names the Journey's stages, which the schema requires (options.stages). */
/** The field whose options are the stages: "stage" on the Journey's own type, the chosen field on a pipeline. */
export const stageFieldOf = (j: Pick<Journey, "stageField">): string => j.stageField ?? "stage";
/** The capabilities allowed to write a stage field: every move goes through the Journey, so its gates, tasks, Automations and time limits cannot be skipped. */
export const STAGE_WRITERS = [
  "journeys.move_stage",
  "journeys.advance",
  "journeys.migrate",
  "journeys.start",
  "journeys.to_pipeline",
];

function typeDef(key: string, name: string, subjectType: string, stages: readonly Stage[]): Record<string, unknown> {
  return {
    key,
    title: name,
    plural: name,
    icon: "route",
    label: "internal",
    titleField: "name",
    statusField: "stage",
    ownerField: "owner",
    group: "Journeys",
    fields: [
      { key: "name", type: "text", title: "Name", required: true },
      {
        key: "stage",
        type: "status",
        title: "Stage",
        options: { stages: stages.map((s) => ({ key: s.key, title: s.title })) },
        writeOnlyBy: STAGE_WRITERS,
      },
      { key: "subject", type: "relation", title: "Subject", required: true, options: { target: subjectType } },
      { key: "owner", type: "person", title: "Owner" },
      { key: "entered_at", type: "datetime", title: "In this stage since" },
    ],
  };
}

/** While journeys.to_pipeline is moving the records nothing moves them: a move now would be written to a record the migration has already copied. */
export function refuseWhileMigrating(ctx: JourneysCtx, j: Journey): void {
  if (j.mode === "migrating")
    raise(ctx, "validation.precondition_failed", `${j.name} is being moved to its new form. Try again in a moment.`, {
      reason: "migrating",
    });
}

export const create = (ctx: JourneysCtx, input: In): Promise<unknown> => {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  return oneAtATime(ctx, name, () => createOne(ctx, input, name));
};

async function createOne(ctx: JourneysCtx, input: In, name: string): Promise<unknown> {
  if (!name) raise(ctx, "validation.precondition_failed", "A Journey needs a name.", { reason: "name_required" });
  if (allJourneys(ctx.db).some((j) => j.name.toLowerCase() === name.toLowerCase()))
    raise(ctx, "validation.duplicate", "A Journey with that name exists.", { reason: "journey_name" });
  const stages: Stage[] = input.stages ?? defaultStages();
  checkStages(ctx, stages);
  const rule = input.startRule as StartRule | undefined;
  // a Start rule nothing can trigger on is refused before anything is created
  if (rule && !compileStartRule({ id: "jrn_check", subjectType: input.subjectType }, rule))
    raise(ctx, "validation.precondition_failed", `Nothing triggers on ${rule.event}.`, {
      reason: "bad_start_event",
      event: rule.event,
    });
  if (input.mode === "pipeline") return createPipeline(ctx, input, name, stages);
  const now = ctx.now();
  const id = newId("jrn", now);
  let recordType = `journey_${slug(name)}`;
  // a deleted Journey's record type stays with its records, so it counts too
  if (recordTypeTaken(ctx.db, recordType)) recordType = `${recordType}_${id.slice(-4)}`;
  if (!ctx.call) raise(ctx, "internal.unavailable", "Records are not available right now.");
  // the record type is made through a controlled path: only journeys.manage is needed, not schema rights
  const def = typeDef(recordType, name, input.subjectType, stages);
  try {
    await ctx.call("schema.apply", {
      ops: [{ op: "type.create", type: recordType, def }],
      reason: `Journey ${name}`,
      idempotencyKey: `jrn-type:${id}`,
    });
  } catch (e) {
    if (!(await typeLeftBehind(ctx, recordType, def))) throw e;
  }
  const j: Journey = clean({
    id,
    name,
    subjectType: input.subjectType,
    recordType,
    version: 1,
    stages,
    startRule: input.startRule as StartRule | undefined,
    createdAt: now,
    updatedAt: now,
  }) as Journey;
  if (j.startRule) j.startAutomationId = await syncStartRule(ctx, j);
  saveJourney(ctx.db, j);
  saveVersion(ctx, j, "Created");
  emitJ(ctx, "journey.created", `entity/${id}`, { journeyId: id, name, recordType, subjectType: j.subjectType });
  emitJ(ctx, "journey.designed", `entity/${id}`, {
    journeyId: id,
    version: 1,
    stages: stages.map((s) => s.key),
    by: me(ctx),
  });
  return { journey: out(j, 0) };
}

/** A Journey that is a pipeline on an existing record type: its records move through the stage field themselves. */
async function createPipeline(ctx: JourneysCtx, input: In, name: string, stages: Stage[]): Promise<unknown> {
  const type = typeof input.recordType === "string" ? input.recordType : "";
  if (!type)
    raise(ctx, "validation.precondition_failed", "Say which record type this Journey runs on.", {
      reason: "type_required",
    });
  if (pipelineOfType(ctx.db, type))
    raise(ctx, "validation.duplicate", "A Journey already runs this record type.", {
      reason: "type_has_journey",
      recordType: type,
    });
  const rule = input.startRule as StartRule | undefined;
  if (rule && !compileStartRule({ id: "jrn_check", subjectType: type }, rule))
    raise(ctx, "validation.precondition_failed", `Nothing triggers on ${rule.event}.`, {
      reason: "bad_start_event",
      event: rule.event,
    });
  const now = ctx.now();
  const id = newId("jrn", now);
  const j: Journey = clean({
    id,
    name,
    subjectType: type,
    recordType: type,
    version: 1,
    stages,
    startRule: rule,
    mode: "pipeline",
    stageField: typeof input.stageField === "string" && input.stageField ? input.stageField : "stage",
    variables: input.variables as Journey["variables"],
    createdAt: now,
    updatedAt: now,
  }) as Journey;
  await bindStageField(ctx, j, { useExisting: input.useExisting === true });
  if (j.startRule) j.startAutomationId = await syncStartRule(ctx, j);
  saveJourney(ctx.db, j);
  saveVersion(ctx, j, "Created");
  emitJ(ctx, "journey.created", `entity/${id}`, { journeyId: id, name, recordType: type, subjectType: type });
  emitJ(ctx, "journey.designed", `entity/${id}`, {
    journeyId: id,
    version: 1,
    stages: stages.map((s) => s.key),
    by: me(ctx),
  });
  return { journey: out(j, 0) };
}

/** A short stable key for a value: the same content gives the same key, a different one gives another. */
export function contentKey(v: unknown): string {
  const text = JSON.stringify(v);
  let h1 = 5381;
  let h2 = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = ((h1 * 33) ^ c) >>> 0;
    h2 = ((h2 * 31) ^ c) >>> 0;
  }
  return `${h1.toString(36)}${h2.toString(36)}${text.length.toString(36)}`;
}

interface FieldNow {
  type?: string;
  options?: { stages?: { key: string; title: string }[] };
  writeOnlyBy?: string[];
}
/** The field as the type has it now, or null when it has none by that key. */
async function fieldNow(ctx: JourneysCtx, type: string, field: string): Promise<FieldNow | null> {
  const got = (await ctx.call!("schema.types.get", { type })) as {
    type?: { fields?: (FieldNow & { key: string })[] };
  } | null;
  return got?.type?.fields?.find((f) => f.key === field) ?? null;
}
/** Stages already on a field first, in their order, then the ones the Journey adds: nothing a field already allows is ever taken away. */
const unionStages = (
  have: readonly { key: string; title: string }[],
  add: readonly { key: string; title: string }[],
) => [...have, ...add.filter((a) => !have.some((h) => h.key === a.key))];

/**
 * The stage field of the type, never replaced: made when the type has none; when it has one, that field has to be a status field, it keeps every option and value it has and gains the Journey's stages, and it becomes writable only
 * through the Journey. Taking over a field people can edit is said and asked for (`useExisting`), because from then on a table edit of it is refused. A field that does not fit refuses before anything changes.
 */
export async function bindStageField(ctx: JourneysCtx, j: Journey, o: { useExisting?: boolean } = {}): Promise<void> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Records are not available right now.");
  const stages = byOrder(j.stages).map((s) => ({ key: s.key, title: s.title }));
  const field = stageFieldOf(j);
  const cur = await fieldNow(ctx, j.recordType, field);
  if (!cur) {
    await ctx.call("schema.apply", {
      ops: [
        {
          op: "field.add",
          type: j.recordType,
          field,
          def: { type: "status", title: "Stage", options: { stages }, writeOnlyBy: STAGE_WRITERS },
        },
      ],
      reason: `Journey ${j.name}`,
      idempotencyKey: `jrn-field:${j.id}`,
    });
    return;
  }
  if (cur.type !== "status")
    raise(
      ctx,
      "validation.precondition_failed",
      `${j.recordType} already has a field called ${field}, and it is not a stage field (it is ${cur.type ?? "another kind"}). Choose another name for the Journey's stage field.`,
      { reason: "stage_field_type", field },
    );
  const writers = cur.writeOnlyBy ?? [];
  const ours = STAGE_WRITERS.every((w) => writers.includes(w));
  if (!ours && o.useExisting !== true)
    raise(
      ctx,
      "validation.precondition_failed",
      `${j.recordType} already has a field called ${field}. Using it for ${j.name} keeps all its stages and values, and from then on it changes only through the Journey: a table edit of it is refused. Confirm to use it, or choose another name.`,
      { reason: "field_in_use", field },
    );
  const have = cur.options?.stages ?? [];
  const merged = unionStages(have, stages);
  if (merged.length === have.length && ours) return;
  await ctx.call("schema.apply", {
    ops: [
      {
        op: "field.update",
        type: j.recordType,
        field,
        def: { options: { stages: merged }, writeOnlyBy: [...new Set([...writers, ...STAGE_WRITERS])] },
      },
    ],
    reason: `Journey ${j.name}`,
    // keyed on what it writes, so two different merges of the same size are two different changes
    idempotencyKey: `jrn-field-up:${j.id}:${contentKey({ stages: merged, writers: [...new Set([...writers, ...STAGE_WRITERS])] })}`,
  });
}

/**
 * The record type's stage field has to allow every stage a record can be in: this design's, and those of the older versions records stay on. Without this a stage added to the design could never be entered: the record refuses the value.
 * Written before the design is saved, so a refusal leaves the Journey as it was.
 */
async function syncStageField(ctx: JourneysCtx, j: Journey): Promise<void> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "Records are not available right now.");
  const seen = new Map<string, string>(byOrder(j.stages).map((s) => [s.key, s.title])); // the design first and in its order: the board draws its lanes from this list
  for (const s of allVersionStages(ctx.db, j.id)) if (!seen.has(s.key)) seen.set(s.key, s.title);
  // what the field already allows stays: a later design only adds
  const now = await fieldNow(ctx, j.recordType, stageFieldOf(j));
  const stages = unionStages(
    [...seen].map(([key, title]) => ({ key, title })),
    now?.options?.stages ?? [],
  );
  await ctx.call("schema.apply", {
    ops: [{ op: "field.update", type: j.recordType, field: stageFieldOf(j), def: { options: { stages } } }],
    reason: `Journey ${j.name} version ${j.version}`,
    idempotencyKey: `jrn-stages:${j.id}:${j.version}`,
  });
}

/** Save a new design. Stages that records are in cannot be dropped; the rest is a new version. */
async function redesign(
  ctx: JourneysCtx,
  j: Journey,
  stages: Stage[],
  startRule: StartRule | null | undefined,
  note: string | undefined,
): Promise<{ j: Journey; changed: boolean }> {
  refuseWhileMigrating(ctx, j);
  checkStages(ctx, stages);
  const keep = new Set(stages.map((s) => s.key));
  const blocking = [
    ...new Set(
      inFlight(ctx.db, j.id)
        .filter((r) => r.version === j.version && !keep.has(r.stage))
        .map((r) => r.stage),
    ),
  ].sort();
  if (blocking.length)
    raise(
      ctx,
      "validation.precondition_failed",
      `Records are in ${blocking.join(", ")}. Move them before removing the stage.`,
      { reason: "stage_in_use", stages: blocking },
    );
  const nextRule = startRule === undefined ? j.startRule : (startRule ?? undefined);
  if (same(stages, j.stages) && same(nextRule, j.startRule)) return { j, changed: false };
  j.stages = stages;
  if (nextRule) j.startRule = nextRule;
  else delete j.startRule;
  j.version += 1;
  j.updatedAt = ctx.now();
  await syncStageField(ctx, j);
  const aid = await syncStartRule(ctx, j);
  if (aid) j.startAutomationId = aid;
  saveJourney(ctx.db, j);
  saveVersion(ctx, j, note);
  emitJ(ctx, "journey.designed", `entity/${j.id}`, {
    journeyId: j.id,
    version: j.version,
    stages: stages.map((s) => s.key),
    by: me(ctx),
  });
  return { j, changed: true };
}

export async function design(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  if (input.expectedVersion !== undefined && input.expectedVersion !== j.version) {
    raise(ctx, "validation.version_conflict", `This Journey is at version ${j.version} now.`, {
      current: j.version,
      expected: input.expectedVersion,
    });
  }
  const r = await redesign(
    ctx,
    j,
    input.stages as Stage[],
    input.startRule as StartRule | null | undefined,
    input.note,
  );
  return {
    journey: out(r.j, countInFlight(ctx.db, j.id)),
    ...(r.j.startAutomationId ? { startAutomationId: r.j.startAutomationId } : {}),
  };
}

export async function rulesSet(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  if (!j.stages.some((s) => s.key === input.stageKey))
    raise(ctx, "validation.not_found", "That stage does not exist.", {
      reason: "no_such_stage",
      stage: input.stageKey,
    });
  const stages = j.stages.map((s) => {
    if (s.key !== input.stageKey) return s;
    const n: Stage = { ...s };
    if (input.exit !== undefined) n.exit = input.exit;
    if (input.timeLimit === null) delete n.timeLimit;
    else if (input.timeLimit !== undefined) n.timeLimit = input.timeLimit;
    return n;
  });
  const r = await redesign(ctx, j, stages, undefined, `Rules of ${input.stageKey}`);
  return { journey: out(r.j, countInFlight(ctx.db, j.id)) };
}

export async function rename(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  const name = String(input.name).trim();
  if (!name) raise(ctx, "validation.precondition_failed", "A Journey needs a name.", { reason: "name_required" });
  if (allJourneys(ctx.db).some((x) => x.id !== j.id && x.name.toLowerCase() === name.toLowerCase()))
    raise(ctx, "validation.duplicate", "A Journey with that name exists.", { reason: "journey_name" });
  if (name !== j.name) {
    j.name = name;
    j.updatedAt = ctx.now();
    saveJourney(ctx.db, j);
    emitJ(ctx, "journey.designed", `entity/${j.id}`, {
      journeyId: j.id,
      version: j.version,
      stages: j.stages.map((s) => s.key),
      by: me(ctx),
    });
  }
  return { journey: out(j, countInFlight(ctx.db, j.id)) };
}

export async function remove(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  refuseWhileMigrating(ctx, j);
  const n = countInFlight(ctx.db, j.id);
  if (n > 0)
    raise(
      ctx,
      "validation.precondition_failed",
      `${n} record${n === 1 ? " is" : "s are"} still in this Journey. Finish or move them first.`,
      { reason: "in_flight", records: n },
    );
  if (j.startAutomationId && ctx.call)
    await ctx.call("automations.set_enabled", { automationId: j.startAutomationId, enabled: false });
  markDeleted(ctx, j.id);
  emitJ(ctx, "journey.deleted", `entity/${j.id}`, { journeyId: j.id, recordType: j.recordType });
  return { deleted: true };
}

// ---- entering and leaving stages ----

type Moved = { record: JRecord; completed: boolean };

/** Make the stage's tasks for a record and run the stage's Automations. Neither blocks the move: a task or Automation that fails to start is reported by its own module. */
async function onEnter(
  ctx: JourneysCtx,
  j: Journey,
  rec: JRecord,
  stage: Stage,
  previous: string | undefined,
  manual: boolean,
  eventId: string,
): Promise<void> {
  if (!ctx.call) return;
  for (const t of stage.tasks) {
    try {
      const made = (await ctx.call(
        "tasks.create",
        clean({
          kind: t.kind ?? "work",
          title: t.title,
          summary: t.description,
          assigned: t.assigned,
          reviewer: t.reviewer,
          approver: t.approver,
          recordId: rec.recordId,
          due: t.dueAfterHours ? ctx.now() + t.dueAfterHours * HOUR : undefined,
          source: { kind: "journey", id: rec.recordId },
          idempotencyKey: `jrn:${rec.recordId}:${stage.key}:${t.key}:${rec.enteredAt}`,
        }),
      )) as { task?: { id?: string } };
      const taskId = made?.task?.id;
      if (!taskId) continue;
      saveTaskLink(ctx.db, rec.recordId, {
        stage: stage.key,
        taskKey: t.key,
        enteredAt: rec.enteredAt,
        taskId,
        required: t.required,
      });
      // "done by an Automation": the Automation starts now, and the task is done when its Run succeeds (the consumer in impl.ts). A Run that fails or cannot start leaves the task for a person.
      if (t.doneByAutomation) {
        try {
          const fired = (await ctx.call(
            "automations.fire",
            clean({
              automationId: t.doneByAutomation,
              trigger: "journey_stage_entered",
              eventId,
              depth: 0,
              origin: `journey:${j.id}`,
              payload: clean({
                journeyId: j.id,
                recordId: rec.recordId,
                stage: stage.key,
                previousStage: previous,
                manual,
                taskKey: t.key,
                taskId,
              }),
              idempotencyKey: `jrn-done:${rec.recordId}:${stage.key}:${t.key}:${rec.enteredAt}`,
            }),
          )) as { runId?: string } | null;
          if (fired?.runId)
            saveTaskLink(ctx.db, rec.recordId, {
              stage: stage.key,
              taskKey: t.key,
              enteredAt: rec.enteredAt,
              taskId,
              required: t.required,
              doneRunId: fired.runId,
            });
        } catch (e) {
          ctx.log?.warn("journeys: the Automation that completes a task could not start", {
            journeyId: j.id,
            recordId: rec.recordId,
            task: t.key,
            automationId: t.doneByAutomation,
            reason: (e as { error?: { message?: string } } | null)?.error?.message ?? "it failed",
          });
        }
      }
      // a task for an agent keeps the key and the backup key it should use
      if (t.assigned.kind === "agent") {
        if (t.keyId) await ctx.call("tasks.working_notes.set", { taskId, key: "key_id", value: t.keyId });
        if (t.backupKeyId)
          await ctx.call("tasks.working_notes.set", { taskId, key: "backup_key_id", value: t.backupKeyId });
      }
    } catch {
      /* the Journey record is in the stage; the missing task shows in the module that failed */
    }
  }
  // a stage that makes a project gives the record its own Project (record, channel, folder, plan); once per record, however often it comes back to the stage.
  // The title is not the Journey record's channel name ("<Journey> <suffix>"): the Project's channel takes its title as a name and a channel name is unique.
  if (stage.makesProject) {
    try {
      await ctx.call("projects.create", {
        type: "project",
        title: `${j.name} project ${rec.recordId.slice(-6)}`,
        idempotencyKey: `jrn-project:${rec.recordId}`,
      });
    } catch (e) {
      // the Journey carries on, but never silently: the reason goes to the log with the trace id and to the Journey owner as a task
      const err = (e as { error?: { message?: string; code?: string; details?: unknown } } | null)?.error;
      const said = err?.message ?? (e instanceof Error ? e.message : "it failed");
      // the refusal's own details name the field or step, so they go with the reason into the log and the task
      const where =
        err?.details !== undefined ? ` (${err.code ?? "error"}: ${JSON.stringify(err.details).slice(0, 400)})` : "";
      const reason = `${said}${where}`;
      ctx.log?.warn("journeys: the stage's project could not be made", {
        journeyId: j.id,
        recordId: rec.recordId,
        stage: stage.key,
        reason,
        traceId: ctx.trace.traceId,
      });
      try {
        await ctx.call("tasks.create", {
          kind: "unblock",
          title: `Project for ${rec.subjectRecordId} could not be made: ${reason}`,
          summary: `The ${j.name} Journey moved on without it. Trace ${ctx.trace.traceId}.`,
          assigned: { kind: "person", id: rec.ownerId },
          recordId: rec.recordId,
          source: { kind: "journey", id: rec.recordId },
          idempotencyKey: `jrn-project-failed:${rec.recordId}:${stage.key}`,
        });
      } catch {
        /* the log line above is the record of it */
      }
    }
  }
  for (const aid of stage.automations) {
    try {
      await ctx.call(
        "automations.fire",
        clean({
          automationId: aid,
          trigger: "journey_stage_entered",
          eventId,
          depth: 0,
          origin: `journey:${j.id}`,
          payload: clean({
            journeyId: j.id,
            recordId: rec.recordId,
            stage: stage.key,
            previousStage: previous,
            manual,
          }),
          idempotencyKey: `jrn-auto:${rec.recordId}:${stage.key}:${aid}:${rec.enteredAt}`,
        }),
      );
    } catch {
      /* an Automation that cannot start does not stop the Journey */
    }
  }
}

/** Open tasks of the stage being left go away with it. */
async function closeStageTasks(ctx: JourneysCtx, rec: JRecord): Promise<void> {
  if (!ctx.call) return;
  for (const l of taskLinks(ctx.db, rec.recordId, rec.stage, rec.enteredAt)) {
    try {
      const t = (await ctx.call("tasks.get", { taskId: l.taskId })) as { task?: { state?: string } };
      if (t?.task?.state && t.task.state !== "done" && t.task.state !== "canceled")
        await ctx.call("tasks.withdraw", { taskId: l.taskId, note: "The record moved on." });
    } catch {
      /* already gone */
    }
  }
}

/** Run the Automations the stage lists for leaving it. Like entering, a failure to start one does not stop the move. */
async function onLeave(
  ctx: JourneysCtx,
  j: Journey,
  rec: JRecord,
  stage: Stage | undefined,
  to: Stage,
  manual: boolean,
  eventId: string,
): Promise<void> {
  if (!ctx.call || !stage?.onLeaving?.length) return;
  for (const aid of stage.onLeaving) {
    try {
      await ctx.call(
        "automations.fire",
        clean({
          automationId: aid,
          trigger: "journey_stage_left",
          eventId,
          depth: 0,
          origin: `journey:${j.id}`,
          payload: clean({ journeyId: j.id, recordId: rec.recordId, stage: stage.key, toStage: to.key }),
          idempotencyKey: `jrn-leave:${rec.recordId}:${stage.key}:${aid}:${rec.enteredAt}`,
        }),
      );
    } catch {
      /* an Automation that cannot start does not stop the Journey */
    }
  }
}

// ---- gates: fields that must be filled to enter or to leave a stage ----

export interface MissingField {
  key: string;
  title: string;
  stage: string;
  when: "enter" | "leave";
}
const blank = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** The fields the move is waiting on: those the stage being left wants filled to leave, and those the stage being entered wants filled to enter. Empty when the move may go ahead. */
export async function missingForMove(
  ctx: JourneysCtx,
  j: Journey,
  rec: JRecord,
  from: Stage | undefined,
  to: Stage,
): Promise<MissingField[]> {
  const wants: { key: string; stage: string; when: "enter" | "leave" }[] = [
    ...(from?.needToLeave ?? []).map((key) => ({ key, stage: from!.key, when: "leave" as const })),
    ...(to.needToEnter ?? []).map((key) => ({ key, stage: to.key, when: "enter" as const })),
  ];
  if (wants.length === 0 || !ctx.call) return [];
  const got = (await ctx.call("records.get", { type: j.recordType, recordId: rec.recordId })) as {
    record?: { fields?: Record<string, unknown> };
  };
  const values = got?.record?.fields ?? {};
  const open = wants.filter((w, i) => blank(values[w.key]) && wants.findIndex((x) => x.key === w.key) === i);
  if (open.length === 0) return [];
  const titles = new Map<string, string>();
  try {
    const d = (await ctx.call("schema.describe", { type: j.recordType })) as {
      types?: { fields?: { key: string; title?: string }[] }[];
    };
    for (const f of d?.types?.[0]?.fields ?? []) if (f.title) titles.set(f.key, f.title);
  } catch {
    /* the keys name them when the titles cannot be read */
  }
  return open.map((w) => ({ key: w.key, title: titles.get(w.key) ?? w.key, stage: w.stage, when: w.when }));
}

/** Refuse a move while required fields are empty. The refusal lists them, so a person, an Automation or an agent can fill them and ask again. */
async function requireFields(
  ctx: JourneysCtx,
  j: Journey,
  rec: JRecord,
  from: Stage | undefined,
  to: Stage,
): Promise<void> {
  const missing = await missingForMove(ctx, j, rec, from, to);
  if (missing.length === 0) return;
  raise(ctx, "validation.precondition_failed", `Fill these first: ${missing.map((m) => m.title).join(", ")}.`, {
    reason: "fields_required",
    fields: missing,
    toStage: to.key,
  });
}

/** Move a record from its stage to another: leave, write the record, enter, run the stage's tasks and Automations. */
export async function moveTo(
  ctx: JourneysCtx,
  j: Journey,
  rec: JRecord,
  to: Stage,
  o: { manual: boolean; reason?: string; stages: readonly Stage[]; ungated?: boolean },
): Promise<Moved> {
  // whatever calls it (a move, an advance, a time limit, a version migration): nothing is written to a record while the Journey is being moved onto its new form
  refuseWhileMigrating(ctx, j);
  const from = rec.stage;
  if (!o.ungated)
    await requireFields(
      ctx,
      j,
      rec,
      o.stages.find((s) => s.key === from),
      to,
    );
  const now = ctx.now();
  const next: JRecord = { ...rec, stage: to.key, enteredAt: now };
  if (to.final) next.completedAt = now;
  else delete next.completedAt;
  // the record is written first: if that fails nothing has changed and nothing has been said
  if (ctx.call)
    await ctx.call("records.update", {
      type: j.recordType,
      recordId: rec.recordId,
      patch:
        j.mode === "pipeline"
          ? { [stageFieldOf(j)]: to.key }
          : { stage: to.key, entered_at: new Date(now).toISOString() },
    });
  await closeStageTasks(ctx, rec);
  saveRecord(ctx.db, next);
  const leftId = emitJ(ctx, "journey.stage_exited", `record/${rec.recordId}`, {
    journeyId: j.id,
    recordId: rec.recordId,
    stage: from,
    toStage: to.key,
  });
  await onLeave(
    ctx,
    j,
    rec,
    o.stages.find((s) => s.key === from),
    to,
    o.manual,
    leftId,
  );
  const evId = emitJ(ctx, "journey.stage_entered", `record/${rec.recordId}`, {
    journeyId: j.id,
    recordId: rec.recordId,
    stage: to.key,
    previousStage: from,
    version: next.version,
    manual: o.manual,
    reason: o.reason,
  });
  await onEnter(ctx, j, next, to, from, o.manual, evId);
  return { record: next, completed: !!to.final };
}

// ---- start ----

export async function start(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  refuseWhileMigrating(ctx, j);
  const key = String(input.idempotencyKey);
  const again = findByKey(ctx.db, ownKey(ctx, key));
  if (again) return { recordId: again.recordId, stage: again.startStage };
  if (findBySubject(ctx.db, j.id, input.subjectRecordId))
    raise(ctx, "validation.duplicate", "That record is already in this Journey.", { reason: "already_enrolled" });
  const stages = byOrder(j.stages);
  const first = input.startStage ? stages.find((s) => s.key === input.startStage) : stages[0];
  if (!first)
    raise(ctx, "validation.precondition_failed", `This Journey has no stage called ${input.startStage}.`, {
      reason: "no_such_stage",
      stage: input.startStage,
    });
  if (first.final)
    raise(ctx, "validation.precondition_failed", "A Journey cannot start in its last stage.", {
      reason: "final_stage",
    });
  if (!ctx.call) raise(ctx, "internal.unavailable", "Records are not available right now.");
  const now = ctx.now();
  const owner = me(ctx);
  if (j.mode === "pipeline") return startPipeline(ctx, j, key, first, String(input.subjectRecordId));
  const made = (await ctx.call("records.create", {
    type: j.recordType,
    fields: {
      name: `${j.name}: ${input.subjectRecordId}`,
      stage: first.key,
      subject: [{ urn: `vyre://${ctx.space}/${j.subjectType}/${input.subjectRecordId}` }],
      owner,
      entered_at: new Date(now).toISOString(),
    },
    idempotencyKey: `jrn-rec:${key}`,
  })) as { record?: { id?: string } };
  const recordId = made?.record?.id;
  if (!recordId) raise(ctx, "internal.unexpected", "The Journey record was not created.");
  let channelId: string | undefined, threadId: string | undefined;
  try {
    const ch = (await ctx.call("channels.create", {
      name: `${j.name} ${recordId.slice(-6)}`,
      visibility: "invite",
      recordId,
      idempotencyKey: `jrn-ch:${key}`,
    })) as { channel?: { channelId?: string; mainThreadId?: string } };
    channelId = ch?.channel?.channelId;
    threadId = ch?.channel?.mainThreadId;
  } catch {
    /* the record works without a channel; handoffs are then not posted */
  }
  const rec: JRecord = clean({
    recordId,
    journeyId: j.id,
    subjectRecordId: input.subjectRecordId,
    version: j.version,
    stage: first.key,
    startStage: first.key,
    enteredAt: now,
    ownerId: owner,
    startKey: ownKey(ctx, key),
    channelId,
    threadId,
    startedAt: now,
  }) as JRecord;
  saveRecord(ctx.db, rec);
  emitJ(ctx, "journey.started", `record/${recordId}`, {
    journeyId: j.id,
    recordId,
    subjectRecordId: input.subjectRecordId,
    stage: first.key,
    version: j.version,
  });
  const evId = emitJ(ctx, "journey.stage_entered", `record/${recordId}`, {
    journeyId: j.id,
    recordId,
    stage: first.key,
    version: j.version,
    manual: false,
  });
  await onEnter(ctx, j, rec, first, undefined, false, evId);
  return { recordId, stage: first.key };
}

/** A record of the pipeline's own type enters the Journey: its stage field is set, no Journey record is made and no channel. */
async function startPipeline(
  ctx: JourneysCtx,
  j: Journey,
  key: string,
  first: Stage,
  recordId: string,
): Promise<unknown> {
  if (findRecord(ctx.db, recordId))
    raise(ctx, "validation.duplicate", "That record is already in this Journey.", { reason: "already_enrolled" });
  const now = ctx.now();
  const owner = me(ctx);
  // the record is written first: if that fails nothing has changed and nothing has been said
  await ctx.call!("records.update", { type: j.recordType, recordId, patch: { [stageFieldOf(j)]: first.key } });
  const rec: JRecord = {
    recordId,
    journeyId: j.id,
    subjectRecordId: recordId,
    version: j.version,
    stage: first.key,
    startStage: first.key,
    enteredAt: now,
    ownerId: owner,
    startKey: ownKey(ctx, key),
    startedAt: now,
  };
  saveRecord(ctx.db, rec);
  emitJ(ctx, "journey.started", `record/${recordId}`, {
    journeyId: j.id,
    recordId,
    subjectRecordId: recordId,
    stage: first.key,
    version: j.version,
  });
  const evId = emitJ(ctx, "journey.stage_entered", `record/${recordId}`, {
    journeyId: j.id,
    recordId,
    stage: first.key,
    version: j.version,
    manual: false,
  });
  await onEnter(ctx, j, rec, first, undefined, false, evId);
  return { recordId, stage: first.key };
}

// ---- moving and advancing ----

async function handoff(ctx: JourneysCtx, rec: JRecord, text: string): Promise<void> {
  if (!ctx.call || !rec.threadId) return;
  try {
    await ctx.call("chat.post", {
      threadId: rec.threadId,
      body: text,
      idempotencyKey: `jrn-post:${rec.recordId}:${ctx.now()}:${text.length}`,
    });
  } catch {
    /* the channel is a convenience */
  }
}

export async function moveStage(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  refuseWhileMigrating(ctx, j);
  const rec = getRecord(ctx, j.id, input.recordId);
  // a move made on a card that changed under the mover is refused, and nothing is written (the board sends the record's version it was looking at)
  if (typeof input.expectedVersion === "number" && ctx.call) {
    const now = (await ctx.call("records.get", { type: j.recordType, recordId: input.recordId }).catch(() => null)) as {
      record?: { version?: number };
    } | null;
    if (typeof now?.record?.version === "number" && now.record.version !== input.expectedVersion)
      raise(ctx, "validation.version_conflict", "It changed first. Look at the card and try again.", {
        reason: "stale",
      });
  }
  const reason = String(input.reason).trim();
  if (!reason)
    raise(ctx, "validation.precondition_failed", "Say why the record is moving.", { reason: "reason_required" });
  const stages = stagesOf(ctx.db, j, rec.version) ?? j.stages;
  const to = stages.find((s) => s.key === input.toStage);
  if (!to)
    raise(
      ctx,
      "validation.precondition_failed",
      `This record's version of the Journey has no stage called ${input.toStage}.`,
      { reason: "no_such_stage", stage: input.toStage },
    );
  if (to.key === rec.stage)
    raise(ctx, "validation.precondition_failed", "The record is already in that stage.", { reason: "already_there" });
  const from = rec.stage;
  const moved = await moveTo(ctx, j, rec, to, { manual: true, reason, stages });
  emitJ(ctx, "journey.moved", `record/${rec.recordId}`, {
    journeyId: j.id,
    recordId: rec.recordId,
    fromStage: from,
    toStage: to.key,
    reason,
    by: me(ctx),
  });
  if (moved.completed)
    emitJ(ctx, "journey.completed", `record/${rec.recordId}`, {
      journeyId: j.id,
      recordId: rec.recordId,
      stage: to.key,
    });
  await handoff(ctx, moved.record, `Moved from ${from} to ${to.key}: ${reason}`);
  return { recordId: rec.recordId, stage: to.key };
}

async function tasksDone(ctx: JourneysCtx, rec: JRecord): Promise<boolean> {
  const required = taskLinks(ctx.db, rec.recordId, rec.stage, rec.enteredAt).filter((l) => l.required);
  if (required.length === 0) return true;
  if (!ctx.call) return false;
  for (const l of required) {
    const t = (await ctx.call("tasks.get", { taskId: l.taskId })) as { task?: { state?: string } };
    if (t?.task?.state !== "done") return false;
  }
  return true;
}

/** Called when a task completes: if the stage's exit rule is met, the record moves to the next stage. Asking again changes nothing. */
export async function advance(ctx: JourneysCtx, input: In): Promise<unknown> {
  const rec = findRecordOrFail(ctx, input.recordId);
  const j = getJourney(ctx, rec.journeyId);
  if (rec.completedAt !== undefined || j.mode === "migrating") return { advanced: false, stage: rec.stage };
  const stages = byOrder(stagesOf(ctx.db, j, rec.version) ?? j.stages);
  const here = stages.find((s) => s.key === rec.stage);
  if (!here || here.final || here.exit.manualOnly) return { advanced: false, stage: rec.stage };
  if (here.exit.requireTasks && !(await tasksDone(ctx, rec))) return { advanced: false, stage: rec.stage };
  const to = stages.find((s) => s.order > here.order);
  if (!to) return { advanced: false, stage: rec.stage };
  // a stage that is waiting on fields keeps the record where it is until they are filled
  if ((await missingForMove(ctx, j, rec, here, to)).length > 0) return { advanced: false, stage: rec.stage };
  const moved = await moveTo(ctx, j, rec, to, { manual: false, stages });
  if (moved.completed)
    emitJ(ctx, "journey.completed", `record/${rec.recordId}`, {
      journeyId: j.id,
      recordId: rec.recordId,
      stage: to.key,
    });
  return { advanced: true, stage: to.key };
}
function findRecordOrFail(ctx: JourneysCtx, recordId: string): JRecord {
  const r = (
    ctx.db.all("SELECT journey_id FROM journeys_records WHERE record_id = ?", recordId) as { journey_id: string }[]
  )[0];
  if (!r) raise(ctx, "permission.not_found", "That Journey record is not available.");
  return getRecord(ctx, r.journey_id, recordId);
}

// ---- counts and limits ----

export async function stageCounts(ctx: JourneysCtx, input: In): Promise<unknown> {
  const j = getJourney(ctx, input.journeyId);
  const now = ctx.now();
  const rows = inFlight(ctx.db, j.id);
  const counts = new Map<string, { count: number; overLimit: number }>();
  const touch = (k: string): { count: number; overLimit: number } => {
    let c = counts.get(k);
    if (!c) {
      c = { count: 0, overLimit: 0 };
      counts.set(k, c);
    }
    return c;
  };
  for (const s of byOrder(j.stages)) touch(s.key);
  for (const r of rows) {
    const c = touch(r.stage);
    c.count += 1;
    const lim = (stagesOf(ctx.db, j, r.version) ?? j.stages).find((s) => s.key === r.stage)?.timeLimit;
    if (lim && now - r.enteredAt >= lim.hours * HOUR) c.overLimit += 1;
  }
  return { stages: [...counts.entries()].map(([stage, c]) => ({ stage, count: c.count, overLimit: c.overLimit })) };
}

async function raiseLimitTask(
  ctx: JourneysCtx,
  rec: JRecord,
  stage: string,
  who: { kind: string; id: string },
  hours: number,
  escalation: boolean,
): Promise<void> {
  if (!ctx.call) return;
  try {
    await ctx.call("tasks.create", {
      kind: "unblock",
      title: `${escalation ? "Escalated: " : ""}${rec.recordId} has been in ${stage} for over ${hours} hours`,
      assigned: who,
      recordId: rec.recordId,
      source: { kind: "journey", id: rec.recordId },
      idempotencyKey: `jrn-limit:${rec.recordId}:${stage}:${rec.enteredAt}:${escalation ? "esc" : "owner"}`,
    });
  } catch {
    /* the breach event is the record of it */
  }
}

/** The scheduler calls this: a stay that went over its stage's limit reaches the owner's Needs you; when the same time has passed again, the escalation role. Each only once. */
export async function checkLimits(ctx: JourneysCtx): Promise<unknown> {
  const now = ctx.now();
  let breached = 0;
  for (const rec of inFlight(ctx.db)) {
    const j = findJourney(ctx.db, rec.journeyId);
    if (!j) continue;
    const stage = (stagesOf(ctx.db, j, rec.version) ?? j.stages).find((s) => s.key === rec.stage);
    const lim = stage?.timeLimit;
    if (!lim) continue;
    const over = now - rec.enteredAt;
    if (over < lim.hours * HOUR) continue;
    const seen = breachOf(ctx.db, rec.recordId, rec.stage, rec.enteredAt);
    if (!seen) {
      saveBreach(ctx.db, rec.recordId, rec.stage, rec.enteredAt, false);
      emitJ(ctx, "journey.time_limit_breached", `record/${rec.recordId}`, {
        journeyId: j.id,
        recordId: rec.recordId,
        stage: rec.stage,
        limitHours: lim.hours,
        escalated: false,
      });
      await raiseLimitTask(ctx, rec, rec.stage, { kind: "person", id: rec.ownerId }, lim.hours, false);
      breached += 1;
    } else if (!seen.escalated && lim.escalateTo && over >= 2 * lim.hours * HOUR) {
      saveBreach(ctx.db, rec.recordId, rec.stage, rec.enteredAt, true);
      emitJ(ctx, "journey.time_limit_breached", `record/${rec.recordId}`, {
        journeyId: j.id,
        recordId: rec.recordId,
        stage: rec.stage,
        limitHours: lim.hours,
        escalated: true,
      });
      await raiseLimitTask(ctx, rec, rec.stage, lim.escalateTo, lim.hours, true);
      breached += 1;
    }
  }
  return { breached };
}

// ---- the tasks of one record, with their state

/** The state the designer shows for a task: todo (todo, doing), in review (in review, awaiting approval), blocked, done. A withdrawn (canceled) task is not listed. */
function journeyTaskState(t: {
  state?: string;
  blocked?: boolean;
}): "todo" | "in_review" | "blocked" | "done" | undefined {
  if (t.state === "canceled") return undefined;
  if (t.state === "done") return "done";
  if (t.blocked === true) return "blocked";
  return t.state === "in_review" || t.state === "awaiting_approval" ? "in_review" : "todo";
}

export async function tasksOf(ctx: JourneysCtx, input: In): Promise<unknown> {
  const recordId = String(input.recordId);
  const rec = findRecord(ctx.db, recordId);
  if (!rec) raise(ctx, "validation.not_found", "That record is not in a Journey.", { reason: "not_in_journey" });
  const stage = input.stage === undefined ? undefined : String(input.stage);
  const out: Record<string, unknown>[] = [];
  for (const l of allTaskLinks(ctx.db, recordId, stage)) {
    if (!ctx.call) break;
    try {
      const t = (
        (await ctx.call("tasks.get", { taskId: l.taskId })) as {
          task?: { title?: string; state?: string; blocked?: boolean; assigned?: unknown };
        }
      ).task;
      const state = t ? journeyTaskState(t) : undefined;
      if (!t || !state) continue;
      out.push(
        clean({
          stage: l.stage,
          taskKey: l.taskKey,
          taskId: l.taskId,
          title: t.title ?? l.taskKey,
          state,
          required: l.required,
          assigned: t.assigned,
        }),
      );
    } catch {
      /* a task that cannot be read is not listed */
    }
  }
  return { tasks: out };
}
