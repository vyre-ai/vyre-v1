// The data steps of a 1.0 Space becoming a 2.0 one (DESIGN-threads-data part B). The SQL migrations (new columns, the session re-key) run by themselves in migrate(); these two need the capabilities, so
// the sync fields, events and access stay true, and they run once the server is up, in the background, as the Space itself:
//   1. assign-project  put old chats under their project (B.1): the host reads what projects, goals and the crew say and hands the list to threads.assign_project
//   2. settle-replies  fold each short, quiet reply chain into its parent and list the rest as threads of their own (B.3), a batch at a time
// Each step is safe to run twice and to stop in the middle: assign-project skips what is linked, settle-replies picks up only chains not yet settled. A step that finished cleanly writes its mark in host_passes
// so the next start skips it; one that left work waiting (a chain whose facts could not be read yet) does not, and tries again at the next start. Nothing is deleted by either step.
import { createHash } from "node:crypto";
import type { HostDb } from "./sqlite.ts";

export const ASSIGN_MARK = "upgrade2:assign-project";
export const SETTLE_MARK = "upgrade2:settle-replies";
const LINK_BATCH = 1000;
const SETTLE_BATCH = 200;

/** One way a 1.0 chat reached a project; the shape threads.assign_project takes. */
export interface PointerLink {
  pointer: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  projectId: string;
  channelId?: string;
  recordId?: string;
  taskId?: string;
  threadId?: string;
}

export interface UpgradeDeps {
  db: Pick<HostDb, "all" | "run" | "exec">;
  /** Calls a capability as the Space itself. */
  invoke: (cap: string, input: Record<string, unknown>) => Promise<unknown>;
  now: () => number;
  log: (msg: string, attrs?: Record<string, unknown>) => void;
  /** Lets the event loop answer between batches. */
  pause?: () => Promise<void>;
}

export interface StepReport {
  step: string;
  skipped: boolean;
  /** What the dry run said would happen, read before anything was written. */
  dryRun?: Record<string, unknown>;
  result?: Record<string, unknown>;
  complete: boolean;
  seconds: number;
}

type Row = Record<string, unknown>;
const text = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

/** Reads a table that may not exist in a Space that never used the module: no table means no rows. */
function rowsOf(db: Pick<HostDb, "all">, sql: string): Row[] {
  try {
    return db.all(sql) as Row[];
  } catch (e) {
    if (e instanceof Error && /no such (table|column)/i.test(e.message)) return [];
    throw e;
  }
}

/** The seven ways a chat reached a project, read from the other modules' own tables, in the order the first match wins (B.1). */
export function collectProjectLinks(db: Pick<HostDb, "all">): PointerLink[] {
  const links: PointerLink[] = [];
  const projects = rowsOf(db, `SELECT "projectId", "recordId", "channelId", "threadId" FROM projects_project`);
  const known = new Set(projects.map((p) => text(p["projectId"])).filter((x): x is string => x !== undefined));
  for (const p of projects) {
    const projectId = text(p["projectId"]);
    if (!projectId) continue;
    const channelId = text(p["channelId"]);
    const recordId = text(p["recordId"]);
    const threadId = text(p["threadId"]);
    if (channelId) links.push({ pointer: 1, projectId, channelId });
    if (recordId) links.push({ pointer: 2, projectId, recordId });
    links.push({ pointer: 3, projectId });
    if (threadId) links.push({ pointer: 4, projectId, threadId });
  }
  for (const r of rowsOf(db, `SELECT "projectId", "taskId", "threadId" FROM projects_plan`)) {
    const projectId = text(r["projectId"]);
    if (!projectId || !known.has(projectId)) continue;
    const taskId = text(r["taskId"]);
    const threadId = text(r["threadId"]);
    if (threadId) links.push({ pointer: 4, projectId, threadId });
    if (taskId) links.push({ pointer: 4, projectId, taskId });
  }
  for (const r of rowsOf(db, `SELECT "projectId", "threadId" FROM projects_filed`)) {
    const projectId = text(r["projectId"]);
    const threadId = text(r["threadId"]);
    if (projectId && threadId && known.has(projectId)) links.push({ pointer: 5, projectId, threadId });
  }
  for (const r of rowsOf(
    db,
    `SELECT g.project_id AS projectId, t.thread_id AS threadId FROM goals_thread t JOIN goals_goal g ON g.id = t.goal_id WHERE g.project_id IS NOT NULL
     UNION SELECT project_id AS projectId, thread_id AS threadId FROM goals_goal WHERE project_id IS NOT NULL AND thread_id IS NOT NULL`,
  )) {
    const projectId = text(r["projectId"]);
    const threadId = text(r["threadId"]);
    if (projectId && threadId && known.has(projectId)) links.push({ pointer: 6, projectId, threadId });
  }
  for (const r of rowsOf(db, `SELECT project_id AS projectId, thread_id AS threadId FROM engine_crew_job WHERE project_id IS NOT NULL`)) {
    const projectId = text(r["projectId"]);
    const threadId = text(r["threadId"]);
    if (projectId && threadId && known.has(projectId)) links.push({ pointer: 7, projectId, threadId });
  }
  return links;
}

const done = (d: UpgradeDeps, mark: string): boolean => d.db.all(`SELECT 1 AS x FROM host_passes WHERE "key" = ?`, mark).length > 0;
const stamp = (d: UpgradeDeps, mark: string): void => {
  d.db.run(`INSERT OR IGNORE INTO host_passes ("key", "at") VALUES (?, ?)`, mark, d.now());
};
const keyOf = (kind: string, body: unknown): string => `upgrade2:${kind}:${createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 24)}`;
const num = (o: unknown, k: string): number => {
  const v = o && typeof o === "object" ? (o as Row)[k] : undefined;
  return typeof v === "number" ? v : 0;
};

/** Step 1: chats under their projects. A dry run first (its numbers are in the report and the log), then the real call in batches. */
export async function assignProjects(d: UpgradeDeps): Promise<StepReport> {
  const t0 = d.now();
  if (done(d, ASSIGN_MARK)) return { step: "assign-project", skipped: true, complete: true, seconds: 0 };
  const links = collectProjectLinks(d.db);
  const total = { linked: 0, unchanged: 0, conflicts: 0, empty: 0 };
  let dry: Record<string, unknown> = { links: links.length };
  for (const dryRun of [true, false]) {
    const sum = { linked: 0, unchanged: 0, conflicts: 0, empty: 0 };
    for (let i = 0; i < links.length; i += LINK_BATCH) {
      const batch = links.slice(i, i + LINK_BATCH);
      const out = await d.invoke("threads.assign_project", { links: batch, dryRun, idempotencyKey: keyOf(dryRun ? "assign-dry" : "assign", batch) });
      sum.linked += num(out, "linked");
      sum.unchanged += num(out, "unchanged");
      sum.empty += num(out, "empty");
      sum.conflicts += Array.isArray((out as Row | null)?.["conflicts"]) ? ((out as Row)["conflicts"] as unknown[]).length : 0;
      await d.pause?.();
    }
    if (dryRun) dry = { links: links.length, ...sum };
    else Object.assign(total, sum);
  }
  stamp(d, ASSIGN_MARK);
  const seconds = (d.now() - t0) / 1000;
  d.log("upgrade: chats put under their projects", { links: links.length, ...total, dryRunSaid: dry, seconds });
  return { step: "assign-project", skipped: false, dryRun: dry, result: { links: links.length, ...total }, complete: true, seconds };
}

/** Step 2: every reply chain folds or is listed as its own thread. A chain that cannot be judged yet waits, and the mark is left unwritten so the next start tries again. */
export async function settleReplies(d: UpgradeDeps): Promise<StepReport> {
  const t0 = d.now();
  if (done(d, SETTLE_MARK)) return { step: "settle-replies", skipped: true, complete: true, seconds: 0 };
  // the dry run counts every chain, by cursor, before anything is written
  const dry = { chains: 0, wouldFold: 0, wouldPromote: 0, wouldWait: 0 };
  let dryCursor: string | undefined;
  for (let batch = 0; batch < 100_000; batch++) {
    const out = (await d.invoke("threads.settle_replies", {
      dryRun: true,
      limit: 1000,
      ...(dryCursor ? { cursor: dryCursor } : {}),
      idempotencyKey: keyOf("settle-dry", `${d.now()}:${batch}`),
    })) as Row | null;
    dry.chains += num(out, "chains");
    dry.wouldFold += num(out, "folded");
    dry.wouldPromote += num(out, "promoted");
    dry.wouldWait += num(out, "later");
    dryCursor = text(out?.["next"]);
    await d.pause?.();
    if (!dryCursor) break;
  }
  const total = { chains: 0, folded: 0, promoted: 0, later: 0, messagesMoved: 0 };
  // one sweep over every chain by cursor; a chain that waits stays unsettled and is met again at the next start
  let cursor: string | undefined;
  for (let batch = 0; batch < 100_000; batch++) {
    const out = (await d.invoke("threads.settle_replies", {
      limit: SETTLE_BATCH,
      ...(cursor ? { cursor } : {}),
      idempotencyKey: keyOf("settle", `${d.now()}:${batch}`),
    })) as Row | null;
    total.chains += num(out, "chains");
    total.folded += num(out, "folded");
    total.promoted += num(out, "promoted");
    total.later += num(out, "later");
    total.messagesMoved += num(out, "messagesMoved");
    cursor = text(out?.["next"]);
    await d.pause?.();
    if (!cursor) break;
  }
  const complete = total.later === 0;
  if (complete) stamp(d, SETTLE_MARK);
  const seconds = (d.now() - t0) / 1000;
  d.log("upgrade: reply chains settled", { ...total, dryRunSaid: dry, complete, seconds });
  return { step: "settle-replies", skipped: false, dryRun: dry, result: total, complete, seconds };
}

/** Runs the steps in order. A step that throws stops the pass and is logged; the marks written so far stay, so the next start resumes. */
export async function runUpgradeSteps(d: UpgradeDeps): Promise<StepReport[]> {
  d.db.exec(`CREATE TABLE IF NOT EXISTS host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER)`);
  const reports: StepReport[] = [];
  for (const step of [assignProjects, settleReplies]) {
    try {
      reports.push(await step(d));
    } catch (e) {
      d.log("upgrade: a step stopped and will be tried again at the next start", { step: step.name, error: e instanceof Error ? e.message : String(e) });
      break;
    }
  }
  return reports;
}
