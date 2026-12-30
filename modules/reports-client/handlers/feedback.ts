// Where feedback lands (ticket 739): one task for the admins, in the project "Vyre feedback", and the entry that code files when the same Vyre action fails twice in an agent turn.
// The automatic entry takes an action id, an error code and a trace id, each held to its own shape, so no words, names, files or secrets can travel in it.
// @reads ../migrations/0002_feedback.sql

import { isHostService } from "../../../lib/trust.ts";
import { asRow, failWith, isAdmin, mint, need, str } from "./submit.ts";
import type { KeptCap, ReportsCtx } from "./submit.ts";

export const PROJECT_TITLE = "Vyre feedback";

const ACTION = /^[a-z][a-z_]{1,30}(\.[a-z][a-z0-9_]{0,40}){1,3}$/;
const CODE = /^internal\.[a-z_]{1,40}$/;
const TRACE = /^[0-9a-f]{32}$/;
const CLOSED = new Set(["done", "cancelled"]);

export const kept = (ctx: ReportsCtx, cap: KeptCap, input: Record<string, unknown>): Promise<unknown> => {
  const keep = need(ctx).sources.keep;
  return keep ? keep(cap, input) : ctx.call(cap as never, input);
};

const saved = (ctx: ReportsCtx, k: string): string | undefined =>
  str(asRow(ctx.db.all("SELECT v FROM reports_client_home WHERE k = ?", k)[0])?.["v"]);
const save = (ctx: ReportsCtx, k: string, v: string): void => {
  ctx.db.run("INSERT OR REPLACE INTO reports_client_home (k, v) VALUES (?, ?)", k, v);
};

/** Whether a task sits in the closed project: only there may it carry a person's words. */
export const inFeedbackProject = (ctx: ReportsCtx, recordId: unknown): boolean =>
  recordId !== undefined && recordId === saved(ctx, "project");

/**
 * The project, made once and used only after it was closed to everyone not added: a new project is open to every member. One that was made but not closed is kept as "made" and closed at the next feedback.
 * Without the server's own calls a member never makes it (the admins would not be in it). Undefined when it cannot be made or closed: the task is filed without one.
 */
async function feedbackProject(ctx: ReportsCtx): Promise<string | undefined> {
  const had = saved(ctx, "project");
  if (had !== undefined) return had;
  if (need(ctx).sources.keep === undefined && ctx.principal.kind === "person" && !isAdmin(ctx)) return undefined;
  try {
    let id = saved(ctx, "made");
    if (id === undefined) {
      const made = asRow(
        await kept(ctx, "projects.create", {
          type: "project",
          title: PROJECT_TITLE,
          idempotencyKey: "reports.feedback:project",
        }),
      );
      id = str(made?.["recordId"]);
      if (id === undefined) return undefined;
      save(ctx, "made", id);
    }
    await kept(ctx, "access.audience_set", {
      resource: { type: "record", id },
      audience: "added",
      idempotencyKey: `reports.feedback:audience:${id}:${mint("rpt")}`,
    });
    save(ctx, "project", id);
    return id;
  } catch {
    return undefined; // no license or no right to make projects: the report itself must still arrive
  }
}

/**
 * A review task for the admins, in the feedback project when there is one. A task outside it is open to the whole Space,
 * so `outside` replaces whatever a person wrote before it is filed there (guard, 739).
 */
export async function fileTask(
  ctx: ReportsCtx,
  task: Record<string, unknown>,
  key: string,
  outside: Record<string, unknown> = {},
): Promise<string | undefined> {
  const project = await feedbackProject(ctx);
  const create = async (extra: Record<string, unknown>, k: string): Promise<string | undefined> => {
    const made = asRow(
      await kept(ctx, "tasks.create", {
        idempotencyKey: k,
        kind: "review",
        assigned: { kind: "role", id: "admin" },
        ...task,
        ...extra,
      }),
    );
    return str(asRow(made?.["task"])?.["id"]);
  };
  if (project === undefined) return create(outside, key);
  try {
    return await create({ recordId: project }, key);
  } catch {
    return create(outside, `${key}:no-project`); // the project is gone or closed to this person
  }
}

const faultTitle = (action: string, code: string, count: number): string =>
  `Vyre failed: ${action} (${code})${count > 1 ? `, ${count} times` : ""}`;

/** The task of a fault is still open and now says the new count. False when it was closed or cannot be changed, so a new one is filed. */
async function recount(ctx: ReportsCtx, taskId: string, title: string, count: number): Promise<boolean> {
  try {
    const got = asRow(asRow(await kept(ctx, "tasks.get", { taskId }))?.["task"]);
    if (!got || CLOSED.has(str(got["state"]) ?? "")) return false;
    await kept(ctx, "tasks.update", { taskId, title, idempotencyKey: `reports.fault:count:${taskId}:${count}` });
    return true;
  } catch {
    return false;
  }
}

export async function fault(ctx: ReportsCtx, input: { action: string; code: string; traceId?: string }) {
  // only the server's own tool layer, which saw the failure: nobody signed in and no agent can file one (guard, 739)
  if (!isHostService(ctx.principal))
    return failWith(ctx.trace.traceId, "permission.no_grant", "Only the server files this, after a failure it saw itself.");
  const bad =
    !ACTION.test(input.action) || !CODE.test(input.code) || (input.traceId !== undefined && !TRACE.test(input.traceId));
  if (bad)
    return failWith(ctx.trace.traceId, "validation.bad_input", "A fault is an action id and an error code of Vyre's own.", {
      errors: ["action or code: not an id"],
    });
  const key = `${input.action} ${input.code}`;
  const row = asRow(ctx.db.all("SELECT times, task_id FROM reports_client_fault WHERE fault = ?", key)[0]);
  const count = Number(row?.["times"] ?? 0) + 1;
  const title = faultTitle(input.action, input.code, count);
  const old = str(row?.["task_id"]);
  let taskId = old !== undefined && (await recount(ctx, old, title, count)) ? old : undefined;
  if (taskId === undefined) {
    const source = mint("rpt");
    const summary = [`Action: ${input.action}.`, `Code: ${input.code}.`];
    if (input.traceId !== undefined) summary.push(`Trace: ${input.traceId}.`);
    taskId = await fileTask(
      ctx,
      {
        title,
        summary: summary.join(" "),
        why: "A Vyre action failed twice in one agent turn.",
        source: { kind: "manual", id: source },
      },
      `reports.fault:${source}`,
    );
  }
  if (row)
    ctx.db.run(
      "UPDATE reports_client_fault SET times = ?, last_at = ?, task_id = ? WHERE fault = ?",
      count,
      ctx.now(),
      taskId ?? null,
      key,
    );
  else
    ctx.db.run(
      "INSERT INTO reports_client_fault (fault, times, first_at, last_at, task_id) VALUES (?, ?, ?, ?, ?)",
      key,
      count,
      ctx.now(),
      ctx.now(),
      taskId ?? null,
    );
  return { count, ...(taskId !== undefined ? { taskId } : {}) };
}
