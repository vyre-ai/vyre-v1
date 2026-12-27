// engine.crew.status (owner, 4 Nov 2026): one read of everything under a chat that works for it, for the Island, the header chip and the Crew pane. Helpers come from engine.helpers.status; teammates from their jobs
// (branch, files from the git summary the job kept). Tokens and cost are the turn rows' own, the model is the one each turn reported, the account is the one that paid. Nothing is estimated: a number that is not
// known is left out (test counts are not kept anywhere yet, so they are not here).
import { oneLine } from "../../../lib/plain-words.ts";
import { testsOf } from "../helper-tests.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { helpersStatus } from "./helpers.ts";
import { jobOut } from "./crew.ts";
import { readsJob } from "./in-the-chat.ts";
import { liveTurns } from "./bridge.ts";
import { agentDisplay } from "../agent-names.ts";
import { listOwn } from "../own-subagents.ts";

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0);
export type MemberState = "working" | "done" | "needs_you" | "failed" | "stopped";
export interface Member {
  /** A subagent is one the engine started inside its own turn (own-subagents.ts): it has no chat of its own, so it has an id of its own too. */
  kind: "helper" | "teammate" | "subagent";
  id: string;
  parentThreadId: string;
  title: string;
  name?: string;
  agentId: string;
  state: MemberState;
  step?: string;
  /** The last few things a subagent did, in plain words. */
  steps?: string[];
  found?: string;
  /** What a subagent returned, in full (cut). */
  answer?: string;
  startedAt: number;
  endedAt?: number;
  elapsedMs: number;
  /** the node of the Run tree that stands for this member, when it has one yet */
  runId?: string;
  model?: string;
  provider?: string;
  accountLabel?: string;
  why?: string;
  fellBackFrom?: string;
  branch?: string;
  files?: Array<{ path: string; added: number; deleted: number }>;
  added?: number;
  deleted?: number;
  merged?: boolean;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
}

const JOB_STATE: Readonly<Record<string, MemberState>> = {
  working: "working",
  waiting: "needs_you",
  paused: "stopped",
  lost: "failed",
  done: "done",
  failed: "failed",
  stopped: "stopped",
  merged: "done",
};

export async function crewStatus(ctx: EngineCtx, input: { threadId: string }) {
  ensure(ctx.db);
  const members: Member[] = [];
  // a teammate is also a helper thread: it is listed once, as a teammate
  const mates = new Set(
    (ctx.db.all("SELECT thread_id FROM engine_crew_job WHERE lead_thread_id = ?", input.threadId) as Row[]).map((r) =>
      String(r["thread_id"]),
    ),
  );
  for (const h of (await helpersStatus(ctx, input)).helpers.filter((x) => !mates.has(x.threadId))) {
    members.push({
      kind: "helper",
      id: h.threadId,
      parentThreadId: input.threadId,
      title: h.title,
      agentId: h.agentId,
      state: h.state,
      ...(h.holdTaskId ? { holdTaskId: h.holdTaskId } : {}),
      ...(h.step ? { step: h.step } : {}),
      ...(h.found ? { found: h.found } : {}),
      startedAt: h.startedAt,
      ...(h.endedAt !== undefined ? { endedAt: h.endedAt } : {}),
      elapsedMs: h.elapsedMs,
      ...(h.model ? { model: h.model } : {}),
      ...(h.provider ? { provider: h.provider } : {}),
      ...(h.accountLabel ? { accountLabel: h.accountLabel } : {}),
      ...(h.why ? { why: h.why } : {}),
      ...(h.fellBackFrom ? { fellBackFrom: h.fellBackFrom } : {}),
      tokensIn: h.tokensIn,
      tokensOut: h.tokensOut,
      costMicros: h.costMicros,
    });
  }
  const accounts = (
    (await ctx.call("engine.accounts.list", {}).catch(() => ({ accounts: [] }))) as {
      accounts: Array<{ ref: string; name?: string; title?: string; aliases?: string[] }>;
    }
  ).accounts;
  const now = ctx.now();
  for (const r of ctx.db.all(
    "SELECT * FROM engine_crew_job WHERE lead_thread_id = ? ORDER BY started_at, rowid",
    input.threadId,
  ) as Row[]) {
    const j = jobOut(r);
    const turns = ctx.db.all(
      "SELECT model, account_ref, tokens_in, tokens_out, cost_micros FROM engine_turns WHERE thread_id = ? ORDER BY started_at, rowid",
      j.threadId,
    ) as Row[];
    const last = turns.at(-1);
    const ref = last && last["account_ref"] ? String(last["account_ref"]) : "";
    const acct = ref
      ? (accounts.find((a) => a.ref === ref) ?? accounts.find((a) => (a.aliases ?? []).includes(ref)))
      : undefined;
    const files =
      (j.result?.["summary"] as { files?: Array<{ path: string; added: number; deleted: number }> } | undefined)
        ?.files ?? [];
    const live =
      j.state === "working"
        ? (
            await liveTurns(ctx, { threadId: j.threadId }).catch(() => ({ turns: [] as Array<{ step?: string }> }))
          ).turns.find((t) => t.step)?.step
        : undefined;
    const end = j.endedAt;
    const reads = await readsJob(ctx, j.threadId);
    const name = (await agentDisplay((cap, i) => ctx.call(cap, i), j.agentId)).name;
    members.push({
      kind: "teammate",
      id: j.threadId,
      jobId: j.jobId,
      parentThreadId: input.threadId,
      title: reads ? j.title : "Helper",
      name,
      agentId: j.agentId,
      state: JOB_STATE[j.state] ?? "working",
      ...(reads && live ? { step: live } : {}),
      ...(reads && typeof j.result?.["text"] === "string" && String(j.result["text"]).trim() !== ""
        ? { found: oneLine(String(j.result["text"])) }
        : {}),
      startedAt: j.startedAt,
      ...(end !== undefined ? { endedAt: end } : {}),
      elapsedMs: Math.max(0, (end ?? now) - j.startedAt),
      ...(last && String(last["model"]) !== "unknown" ? { model: String(last["model"]) } : {}),
      ...(acct ? { accountLabel: acct.name ?? acct.title ?? ref } : {}),
      branch: j.branch,
      files: reads ? files : [],
      added: reads ? files.reduce((n, f) => n + f.added, 0) : 0,
      deleted: reads ? files.reduce((n, f) => n + f.deleted, 0) : 0,
      merged: j.state === "merged",
      tokensIn: turns.reduce((n, t) => n + num(t["tokens_in"]), 0),
      tokensOut: turns.reduce((n, t) => n + num(t["tokens_out"]), 0),
      costMicros: turns.reduce((n, t) => n + num(t["cost_micros"]), 0),
    });
  }
  // the subagents a command-line engine started in its own turns: one row each, read as the helpers are
  // a chat with no subagents costs one indexed read here and nothing more
  const hasOwn =
    (ctx.db.all("SELECT 1 AS x FROM engine_own_subagent WHERE thread_id = ? LIMIT 1", input.threadId) as Row[]).length >
    0;
  const liveIds = new Set(
    hasOwn
      ? (
          await liveTurns(ctx, { threadId: input.threadId }).catch(() => ({ turns: [] as Array<{ turnId: string }> }))
        ).turns.map((t) => t.turnId)
      : [],
  );
  // Who sees what of a subagent (F51): the person the agent's turn acted for sees the whole row. Everyone else who can read the chat sees that it exists, that it is a helper, its state and its clock; never its task
  // line, its steps or its answer, which ran with the asker's reach and which the agent never chose to say to the room. Applied here, when the row is served, so stored rows are covered.
  const me = ctx.actingFor ?? ctx.principal.id;
  let others = 0;
  for (const x of listOwn(ctx.db, input.threadId, liveIds)) {
    const end = x.endedAt;
    const mine = x.asker === me;
    if (!mine) others += 1;
    members.push({
      kind: "subagent",
      id: `sub_${x.callId.replace(/[^A-Za-z0-9]/g, "")}`,
      parentThreadId: input.threadId,
      title: mine ? (x.title === "" ? "Helper" : x.title) : `Helper ${others}`,
      agentId: x.agentId,
      state:
        x.state === "working" ? "working" : x.state === "done" ? "done" : x.state === "failed" ? "failed" : "stopped",
      ...(mine && x.found ? { found: oneLine(x.found), answer: x.found } : {}),
      ...(mine && x.step && x.state === "working" ? { step: x.step } : {}),
      startedAt: x.startedAt,
      ...(end !== undefined ? { endedAt: end } : {}),
      elapsedMs: Math.max(0, (end ?? now) - x.startedAt),
      tokensIn: 0,
      tokensOut: 0,
      costMicros: 0,
    });
  }
  for (const m of members) {
    if (m.kind === "subagent") continue;
    const t = testsOf(ctx.db, m.id);
    if (t && (await readsJob(ctx, m.id))) m.tests = t;
  }
  // the node behind each member, for the tile to read its step, need, stuck and dependencies; a member with no node yet (or none this person may read) has none
  try {
    const found = (await ctx.call("runs.node.find", {
      threadIds: members
        .filter((m) => m.kind !== "subagent")
        .map((m) => m.id)
        .slice(0, 50),
      keys: members
        .filter((m) => m.kind === "subagent")
        .map((m) => `sub:${m.parentThreadId}:${m.id}`)
        .slice(0, 50),
    })) as { byThread?: Record<string, string>; byKey?: Record<string, string> };
    for (const m of members) {
      const id = m.kind === "subagent" ? found.byKey?.[`sub:${m.parentThreadId}:${m.id}`] : found.byThread?.[m.id];
      if (id) m.runId = id;
    }
    // a member whose own chat never started (a helper that was to start after another that failed) still reads "working" there: its node knows better. A failed or stopped node ends it, and the totals follow.
    for (const m of members) {
      if (!m.runId || (m.state !== "working" && m.state !== "needs_you")) continue;
      const n = (await ctx.call("runs.node.get", { runId: m.runId }).catch(() => undefined)) as
        | { node?: { status?: string; endedAt?: number } }
        | undefined;
      const st = n?.node?.status;
      if (st !== "failed" && st !== "stopped") continue;
      m.state = st;
      const ended = n?.node?.endedAt;
      if (ended !== undefined) {
        m.endedAt = ended;
        m.elapsedMs = Math.max(0, ended - m.startedAt);
      }
      delete m.step;
    }
  } catch {
    /* no run tree to ask, or nothing there: the members stand as they were */
  }
  const by = (s: MemberState): number => members.filter((m) => m.state === s).length;
  const totals = {
    members: members.length,
    working: by("working"),
    done: by("done"),
    needsYou: by("needs_you"),
    failed: by("failed"),
    stopped: by("stopped"),
    tokensIn: members.reduce((n, m) => n + m.tokensIn, 0),
    tokensOut: members.reduce((n, m) => n + m.tokensOut, 0),
    costMicros: members.reduce((n, m) => n + m.costMicros, 0),
    filesChanged: new Set(members.flatMap((m) => (m.files ?? []).map((f) => f.path))).size,
    added: members.reduce((n, m) => n + (m.added ?? 0), 0),
    deleted: members.reduce((n, m) => n + (m.deleted ?? 0), 0),
    elapsedMs: members.reduce((n, m) => Math.max(n, m.elapsedMs), 0),
  };
  return { members, totals };
}
