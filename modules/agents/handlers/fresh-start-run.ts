// A fresh start of a Space (Forum #kqz0bpb4), the deleting. The press takes a backup, opens it again, moves the files people kept, and writes one row; the job below does the rest and finds its place after a restart.
// Only what was there at the press goes: an agent or chat somebody makes in their new first start is younger than the row and stays. Every agent goes through the one job that deletes an agent (erase.ts).
import { agentOf, ensure, raise } from "../projections.ts";
import type { AgentRec, AgentsCtx } from "../projections.ts";
import { retire } from "./crud.ts";
import { agentHeld, start } from "./erase.ts";
import { freshStartEmptyFolders, hook, ownerOnly } from "./fresh-start.ts";
import { unstuck, watchFreshStart } from "./fresh-start-stuck.ts";

type Row = Record<string, unknown>;
/** The ids of the chats that went, kept under this name until the event log is cleared of them. */
const LOG_IDS = "fresh-start";

const active = (ctx: Pick<AgentsCtx, "db">): Row | undefined =>
  (ctx.db.all("SELECT * FROM agents_fresh_start WHERE doneAt IS NULL ORDER BY at LIMIT 1") as Row[])[0];

/** Does this agent go with a fresh start? Then nobody is told of it one agent at a time. */
export function inFreshStart(ctx: Pick<AgentsCtx, "db">, agentId: string): boolean {
  return (
    ctx.db.all(
      `SELECT 1 FROM agents_fresh_start f JOIN agents_agent a ON a.createdAt <= f.at WHERE a.id = ? AND f.doneAt IS NULL`,
      agentId,
    ).length > 0
  );
}

const agentsBefore = (ctx: AgentsCtx, at: number): AgentRec[] =>
  (ctx.db.all("SELECT * FROM agents_agent WHERE createdAt <= ? ORDER BY id", at) as Row[]).map(agentOf);

export async function freshStartRun(
  ctx: AgentsCtx,
  input: { space: string; confirm: boolean },
): Promise<{ started: boolean; backupId: string }> {
  ensure(ctx.db);
  ownerOnly(ctx);
  if (input.space !== ctx.space)
    raise(ctx, "validation.precondition_failed", "This is another Space. Nothing was changed.", { reason: "other_space" });
  if (input.confirm !== true)
    raise(ctx, "validation.precondition_failed", "Say yes to starting fresh first. Nothing was changed.", { reason: "confirm" });
  const running = active(ctx);
  if (running) return { started: false, backupId: String(running["backupId"]) };
  // the line is drawn before the backup: what somebody makes while it runs is not in it, so that stays
  const at = ctx.now();
  const chats = await hook<{ held: boolean }>(ctx, "chat.fresh_start_clear", { before: at, dry: true });
  const memory = await hook<{ held: boolean }>(ctx, "memory.fresh_start_clear", { before: at, dry: true });
  let held = chats.held || memory.held;
  for (const a of agentsBefore(ctx, at)) held ||= await agentHeld(ctx, a);
  if (held)
    raise(ctx, "validation.precondition_failed", "Something here is on legal hold, so this Space can not start fresh. Nothing was changed.", {
      reason: "legal_hold",
    });
  const { backupId } = await hook<{ backupId: string }>(ctx, "backup.fresh_start", {});
  await freshStartEmptyFolders(ctx, at);
  const other = active(ctx); // a second press while the backup ran
  if (other) return { started: false, backupId: String(other["backupId"]) };
  ctx.db.run(
    `INSERT INTO agents_fresh_start ("at", "by", "backupId", "step") VALUES (?, ?, ?, 'stop')`,
    at,
    ctx.principal.id,
    backupId,
  );
  return { started: true, backupId };
}

const say = (e: unknown): string =>
  e instanceof Error ? e.message : ((e as { error?: { message?: string } } | null)?.error?.message ?? "error");

/** One pass of the job, and a look at whether it gets on: the owner hears of one that is stuck (fresh-start-stuck.ts). Telling them may fail; it is tried again on the next pass and never holds up the job. */
export async function freshStartPass(ctx: AgentsCtx): Promise<string[]> {
  ensure(ctx.db);
  const job = active(ctx);
  const left = job ? await onePass(ctx, job) : 0;
  const now = active(ctx);
  try {
    if (job && now && now["at"] === job["at"]) await watchFreshStart(ctx, Number(job["at"]), String(job["by"]), String(now["step"]), left);
    else if (!now) await unstuck(ctx);
  } catch (e) {
    ctx.log.warn("agents: the owner could not be told how a fresh start goes, it tries again", { error: say(e) });
  }
  return [];
}

/** A step that fails is said in the log and tried again on the next pass; the steps after it wait. Answers how many chats are still to go. */
async function onePass(ctx: AgentsCtx, job: Row): Promise<number> {
  const at = Number(job["at"]);
  const by = String(job["by"]);
  let step = String(job["step"]);
  const go = (next: string): void => {
    step = next;
    ctx.db.run(`UPDATE agents_fresh_start SET "step" = ? WHERE "at" = ?`, next, at);
  };
  try {
    // nothing works on while its chats go, and one that was brought back from Trash meanwhile stops again
    for (const a of agentsBefore(ctx, at)) if (a.deletedAt === undefined) await retire(ctx, a, by, true);
    const keepIds = (ids: string[]): void => {
      for (const id of ids) ctx.db.run("INSERT OR IGNORE INTO agents_erase_ids (agentId, id) VALUES (?, ?)", LOG_IDS, id);
    };
    if (step === "stop") {
      // the whole list is saved before the first chat goes: after a stop in the middle nothing else could say which chats the event log still speaks of
      keepIds((await hook<{ ids: string[] }>(ctx, "chat.fresh_start_clear", { before: at, dry: true })).ids);
      go("chats");
      return 0;
    }
    if (step === "chats") {
      const r = await hook<{ ids: string[]; left: number }>(ctx, "chat.fresh_start_clear", { before: at });
      keepIds(r.ids);
      if (r.left > 0) return r.left;
      go("memory");
    }
    if (step === "memory") {
      await hook(ctx, "memory.fresh_start_clear", { before: at });
      go("agents");
    }
    if (step === "agents") {
      const agents = agentsBefore(ctx, at);
      for (const a of agents)
        if (ctx.db.all("SELECT 1 FROM agents_erase WHERE agentId = ?", a.id).length === 0) start(ctx, a, by);
      if (agents.length > 0) return 0;
      go("log");
    }
    if (step === "log") {
      const ids = (ctx.db.all("SELECT id FROM agents_erase_ids WHERE agentId = ?", LOG_IDS) as Row[]).map((r) => String(r["id"]));
      // before the log forgets which chats went: a task lets go of its chat, and a project that lost its chat gets a new one
      await hook(ctx, "tasks.chats_gone", { ids });
      await hook(ctx, "projects.new_chats", { ids });
      await hook(ctx, "search.fresh_start_clear", { ids });
      if (ids.length > 0) await ctx.call?.("host.hook.call.governance.erase_agent", { input: { agentId: ids[0], ids } });
      ctx.db.run("DELETE FROM agents_erase_ids WHERE agentId = ?", LOG_IDS);
      ctx.db.run(`UPDATE agents_fresh_start SET "step" = 'done', "doneAt" = ? WHERE "at" = ?`, ctx.now(), at);
    }
  } catch (e) {
    ctx.log.warn("agents: a fresh start could not finish a step, it tries again", {
      step,
      error: say(e),
    });
  }
  return 0;
}
