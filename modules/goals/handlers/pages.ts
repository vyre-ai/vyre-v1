// A goal's written pages (ENGINE.md, "The centre"): what proves each piece of the plan done, and the Decisions board of open questions, decisions and facts.
// Criteria are set before the work by whoever sets them, and only that person may change them; the one doing the work cannot say it is done. The board is append only: nothing is edited or removed.
import {
  clean,
  emit,
  ensure,
  isHelper,
  isLead,
  isOwner,
  isSystem,
  note,
  raise,
  said,
  visible,
} from "../projections.ts";
import type { GoalsCtx, Who } from "../projections.ts";
import { criteriaOf, saveCriteria, tokenOf, whoOfToken } from "./criteria-store.ts";
import type { Criterion } from "./criteria-store.ts";
import { NOT_STARTED, planTasks, tryCall, waits } from "./life.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the same loose input type as caps.ts
type Obj = Record<string, unknown>;

const same = (a: Who, b: Who): boolean => a.kind === b.kind && a.id === b.id;
/** The person an agent acts for, else the caller: the one a piece of work is really held by. */
const me = (ctx: Pick<GoalsCtx, "principal" | "actingFor">): string => ctx.actingFor ?? ctx.principal.id;

function piece(ctx: GoalsCtx, goalId: string, taskId: string): { taskId: string; title: string; state: string } {
  const t = planTasks(ctx, goalId).find((x) => x.taskId === taskId);
  if (!t) raise(ctx, "validation.not_found", "That piece of work is not in this goal's plan.", { taskId });
  return t;
}

const answerOf = (ctx: GoalsCtx, goalId: string, taskId: string) => {
  const c = criteriaOf(ctx, goalId, taskId);
  return { criteria: c.items, ...(c.setBy ? { setBy: c.setBy } : {}) };
};

/** goals.criteria.set: write what done means for one piece of the plan, replacing the list. */
export async function criteriaSet(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  const p = piece(ctx, g.id, input.taskId);
  if (!isOwner(ctx, g) && !isLead(ctx, g) && !isSystem(ctx))
    raise(ctx, "validation.precondition_failed", "The lead agent or the owner writes what done means.", {
      reason: "not_planner",
    });
  const had = criteriaOf(ctx, g.id, p.taskId);
  const me: Who = whoOfToken(tokenOf(ctx));
  // whoever wrote them changes them; the owner, a person, always may (a person's edit wins)
  if (had.setBy && !same(had.setBy, me) && !isOwner(ctx, g) && !isSystem(ctx))
    raise(
      ctx,
      "validation.precondition_failed",
      "Someone else wrote these, and only they or the owner can change them.",
      {
        reason: "not_setter",
      },
    );
  // done means what was written before the work: once the work has started, changing or clearing it is the owner's, in person, and never an agent's
  if (!NOT_STARTED.has(p.state) && !isOwner(ctx, g))
    raise(
      ctx,
      "validation.precondition_failed",
      "Work on this piece has started, so only the owner can change what done means.",
      { reason: "work_started" },
    );
  const items = (input.criteria as Array<{ text: string; how?: string }>).map((c) =>
    clean({ text: c.text.trim(), how: c.how?.trim() }),
  );
  if (items.some((c) => c.text === ""))
    raise(ctx, "validation.bad_input", "A criterion needs words.", { reason: "empty_criterion" });
  // a piece that was met (every criterion) and whose criteria then change is no longer met: it was met against other words
  const wasMet = had.items.length > 0 && had.items.every((c) => c.met);
  const changed =
    items.length !== had.items.length || items.some((c, i) => c["text"] !== had.items[i]!.text || (c["how"] ?? had.items[i]!.how) !== had.items[i]!.how);
  saveCriteria(ctx, g.id, p.taskId, items as Array<{ text: string; how?: string }>, tokenOf(ctx));
  if (wasMet && changed) {
    ctx.db.run(
      "UPDATE goals_criterion SET met = 0, met_at = NULL, met_by = NULL, evidence = NULL WHERE goal_id = ? AND task_id = ?",
      g.id,
      p.taskId,
    );
    note(ctx, g.id, "criteria", said(ctx, `reopened "${p.title}": what done means changed after it was met.`), p.taskId);
  }
  note(
    ctx,
    g.id,
    "criteria",
    items.length === 0
      ? said(ctx, `cleared what done means for "${p.title}".`)
      : said(
          ctx,
          `wrote what done means for "${p.title}": ${items.length} ${items.length === 1 ? "criterion" : "criteria"}.`,
        ),
    p.taskId,
  );
  emit(ctx, g, "goal.updated", { fields: ["criteria"], by: ctx.principal.id });
  return answerOf(ctx, g.id, p.taskId);
}

/** goals.criteria.check: say that one criterion is met (or not), and how it was checked. Never the one doing the work. */
export async function criteriaCheck(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  const p = piece(ctx, g.id, input.taskId);
  const row = (
    ctx.db.all(
      "SELECT idx, text FROM goals_criterion WHERE goal_id = ? AND task_id = ? AND idx = ?",
      g.id,
      p.taskId,
      input.index,
    ) as Obj[]
  )[0];
  if (!row) raise(ctx, "validation.not_found", "That criterion does not exist.", { index: input.index });
  if (!isOwner(ctx, g) && !isSystem(ctx)) {
    if (!isLead(ctx, g) && !isHelper(ctx, g))
      raise(ctx, "validation.precondition_failed", "The lead agent, a helper or the owner checks a criterion.", {
        reason: "not_checker",
      });
    const got = await tryCall<{ task?: { assigned?: Who } }>(ctx, "tasks.get", { taskId: p.taskId });
    // who holds the piece must be known: a checker is never let through on a guess
    if (got?.task === undefined)
      raise(
        ctx,
        "validation.precondition_failed",
        "Could not tell who is doing this piece of work, so it is not checked now. Try again, or ask the owner.",
        { reason: "worker_unknown" },
      );
    const held = got.task.assigned;
    if (held && (held.id === ctx.principal.id || held.id === me(ctx)))
      raise(
        ctx,
        "validation.precondition_failed",
        "The one doing a piece of work cannot say it is done. Another agent or the owner checks it.",
        { reason: "worker_cannot_check" },
      );
  }
  const met = input.met === true;
  ctx.db.run(
    `UPDATE goals_criterion SET met = ?, met_at = ?, met_by = ?, how = CASE WHEN ? = '' THEN how ELSE ? END, evidence = ? WHERE goal_id = ? AND task_id = ? AND idx = ?`,
    met ? 1 : 0,
    met ? ctx.now() : null,
    met ? tokenOf(ctx) : null,
    (input.how ?? "").trim(),
    (input.how ?? "").trim(),
    met ? (input.evidence ?? null) : null,
    g.id,
    p.taskId,
    input.index,
  );
  note(
    ctx,
    g.id,
    "criteria",
    said(ctx, `${met ? "checked" : "reopened"} "${String(row["text"])}" on "${p.title}".`),
    p.taskId,
  );
  emit(ctx, g, "goal.updated", { fields: ["criteria"], by: ctx.principal.id });
  return answerOf(ctx, g.id, p.taskId);
}

export type { Criterion };

// ---- Decisions ----

export interface BoardLine {
  id: string;
  kind: "question" | "decision" | "fact";
  text: string;
  by: Who;
  at: number;
  evidence?: { kind: string; id: string; note: string };
  clash?: string;
  answers?: string;
  answered?: boolean;
  ask?: boolean;
  waitingOn?: Who;
}

function lineOf(r: Obj, answered: Set<string>): BoardLine {
  const l: BoardLine = {
    id: String(r["id"]),
    kind: r["kind"] as BoardLine["kind"],
    text: String(r["text"]),
    by: whoOfToken(String(r["by"])),
    at: Number(r["at"]),
  };
  if (typeof r["ev_kind"] === "string" && r["ev_kind"] !== "")
    l.evidence = { kind: r["ev_kind"], id: String(r["ev_id"] ?? ""), note: String(r["ev_note"] ?? "") };
  if (typeof r["clash"] === "string" && r["clash"] !== "") l.clash = r["clash"];
  if (typeof r["answers"] === "string" && r["answers"] !== "") l.answers = r["answers"];
  if (l.kind === "question" && answered.has(l.id)) l.answered = true;
  return l;
}

function written(ctx: GoalsCtx, goalId: string): BoardLine[] {
  ensure(ctx.db);
  const rows = ctx.db.all("SELECT * FROM goals_board WHERE goal_id = ? ORDER BY seq", goalId) as Obj[];
  const answered = new Set(
    rows.flatMap((r) => (typeof r["answers"] === "string" && r["answers"] !== "" ? [r["answers"]] : [])),
  );
  return rows.map((r) => lineOf(r, answered));
}

/** goals.board: the open questions (what agents asked and nobody answered, then the questions written here), the decisions and the facts, oldest first. */
export async function boardGet(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  const lines = written(ctx, g.id);
  const asks: BoardLine[] = waits(ctx, g.id).map((w) => ({
    id: w.taskId,
    kind: "question",
    text: w.title,
    by: { kind: "agent", id: g.leadAgentId },
    at: w.since,
    ask: true,
    ...(w.assigned ? { waitingOn: w.assigned } : {}),
  }));
  return {
    questions: [...asks, ...lines.filter((l) => l.kind === "question" && !l.answered)],
    decisions: lines.filter((l) => l.kind === "decision"),
    facts: lines.filter((l) => l.kind === "fact"),
    zone: g.zone,
  };
}

/** goals.board.add: write one line. Anyone who can see the goal may; an agent's fact carries its evidence. Append only. */
export async function boardAdd(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  const kind = input.kind as BoardLine["kind"];
  const text = String(input.text).trim();
  if (text === "") raise(ctx, "validation.bad_input", "A line needs words.", { reason: "empty_line" });
  if (kind === "fact" && ctx.principal.kind === "agent" && !input.evidence)
    raise(ctx, "validation.precondition_failed", "A fact needs its evidence: a record or a file.", {
      reason: "needs_evidence",
    });
  const lines = written(ctx, g.id);
  if (input.disagreesWith !== undefined) {
    if (kind !== "fact")
      raise(ctx, "validation.bad_input", "Only a fact can disagree with a fact.", { reason: "clash_kind" });
    if (!lines.some((l) => l.kind === "fact" && l.id === input.disagreesWith))
      raise(ctx, "validation.not_found", "That fact does not exist.", { id: input.disagreesWith });
  }
  if (input.answers !== undefined) {
    if (kind !== "decision")
      raise(ctx, "validation.bad_input", "Only a decision answers a question.", { reason: "answers_kind" });
    const q = lines.find((l) => l.kind === "question" && l.id === input.answers);
    if (!q) raise(ctx, "validation.not_found", "That question does not exist.", { id: input.answers });
    if (q.answered)
      raise(ctx, "validation.precondition_failed", "That question is answered already.", { reason: "answered" });
  }
  const by = tokenOf(ctx);
  // the same line again from the same writer is the line already there (a retried call writes once)
  const dupId = (
    ctx.db.all(
      `SELECT id FROM goals_board WHERE goal_id = ? AND kind = ? AND text = ? AND "by" = ? LIMIT 1`,
      g.id,
      kind,
      text,
      by,
    )[0] as Obj | undefined
  )?.["id"];
  if (dupId !== undefined) return { line: lines.find((l) => l.id === dupId)! };
  const seq = Number(
    (ctx.db.all("SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM goals_board WHERE goal_id = ?", g.id)[0] as Obj)["n"],
  );
  const id = `${kind === "question" ? "q" : kind === "decision" ? "d" : "f"}${seq}`;
  const ev = input.evidence as { kind: string; id: string; note?: string } | undefined;
  ctx.db.run(
    `INSERT INTO goals_board (goal_id, seq, id, kind, text, "by", at, ev_kind, ev_id, ev_note, clash, answers) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    g.id,
    seq,
    id,
    kind,
    text,
    by,
    ctx.now(),
    ev?.kind ?? null,
    ev?.id ?? null,
    ev?.note ?? null,
    input.disagreesWith ?? null,
    input.answers ?? null,
  );
  note(
    ctx,
    g.id,
    "board",
    said(
      ctx,
      `wrote ${kind === "fact" ? "a fact" : kind === "decision" ? "a decision" : "a question"}: ${text.length > 120 ? `${text.slice(0, 117)}...` : text}`,
    ),
    id,
  );
  emit(ctx, g, "goal.updated", { fields: ["board"], by: ctx.principal.id });
  const line = written(ctx, g.id).find((l) => l.id === id)!;
  return { line };
}
