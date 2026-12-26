// Which agent tabs close by themselves. Code, no model: 5 minutes after the job ends (the chat is closed or the helper finishes), else a day after the last use. Never one a person opened, holds or is looking
// at, nor one with something running or waited for. The closing itself is the handlers' (handed in), so this file only decides.
import { rawDbOf } from "../../host/src/ctx/db.ts";
import { ensure, holderOf, SESSION_SELECT, sessionOf } from "./projections.ts";
import type { SessionRow, TermCtx } from "./projections.ts";

export const ENDED_CLOSE_MS = 5 * 60_000;
export const IDLE_CLOSE_MS = 24 * 60 * 60_000;
/** A person who read, drew or typed in a tab this lately is looking at it. A live view counts for as long as it is open. */
export const LOOKING_MS = 10 * 60_000;
/** Open tabs one person may have on one agent's computer, the agent's own among them. */
export const MAX_TABS = 30;

// in memory: a person who is still looking asks again at once after a restart. Kept per database, not per handle: every call and every run of the job gets a new handle
const looked = new WeakMap<object, Map<string, number>>();
const baseOf = (ctx: TermCtx): object => rawDbOf(ctx.db) ?? ctx.db;

export function lookedAt(ctx: TermCtx, terminalId: string): void {
  if (ctx.principal.kind !== "person") return;
  const at = looked.get(baseOf(ctx)) ?? new Map<string, number>();
  looked.set(baseOf(ctx), at.set(terminalId, ctx.now()));
}

/** An agent used a tab: it belongs to the chat that used it last, and no job of it has ended. */
export function tabUsed(ctx: TermCtx, terminalId: string): void {
  if (ctx.principal.kind !== "agent") return;
  ctx.db.run(
    "INSERT INTO terminal_tab_use (terminal_id, thread_id, ended_at) VALUES (?, ?, NULL) ON CONFLICT (terminal_id) DO UPDATE SET thread_id = excluded.thread_id, ended_at = NULL",
    terminalId,
    ctx.thread ?? null,
  );
}

// a tab an agent opened: a person who opens the agent's tab for it (terminal.open own) is the actor, so it is theirs
const AGENTS_TABS = `${SESSION_SELECT} LEFT JOIN terminal_tab_use u ON u.terminal_id = s.terminal_id WHERE s.closed_at IS NULL AND t.kind IN ('agent', 'helper') AND t.actor LIKE 'agt!_%' ESCAPE '!'`;

/** The job in this chat ended: its agent tabs close soon. `helpersOnly`: a turn that ended is the end of a helper, not of a chat. */
export function jobEnded(ctx: TermCtx, threadId: unknown, helpersOnly: boolean): number {
  if (typeof threadId !== "string" || threadId === "") return 0;
  ensure(ctx.db);
  const rows = ctx.db.all(
    `SELECT s.terminal_id AS id FROM terminal_sessions s JOIN terminal_tabs t ON t.terminal_id = s.terminal_id LEFT JOIN terminal_tab_use u ON u.terminal_id = s.terminal_id WHERE s.closed_at IS NULL AND COALESCE(u.thread_id, t.thread_id) = ?${helpersOnly ? " AND t.kind = 'helper'" : ""}`,
    threadId,
  ) as Array<{ id: string }>;
  for (const r of rows)
    ctx.db.run(
      "INSERT INTO terminal_tab_use (terminal_id, thread_id, ended_at) VALUES (?, ?, ?) ON CONFLICT (terminal_id) DO UPDATE SET ended_at = excluded.ended_at",
      r.id,
      threadId,
      ctx.now(),
    );
  return rows.length;
}

/** The chat went on (a new turn, or opened again): its job has not ended after all, so its tabs stay. */
export function jobResumed(ctx: TermCtx, threadId: unknown): void {
  if (typeof threadId !== "string" || threadId === "") return;
  ensure(ctx.db);
  ctx.db.run("UPDATE terminal_tab_use SET ended_at = NULL WHERE thread_id = ?", threadId);
}

export interface TabActions {
  /** Something runs in it now, as the machine says. */
  busy(x: SessionRow): Promise<boolean>;
  /** A live view of it is open. */
  watched(terminalId: string): boolean;
  close(x: SessionRow): Promise<void>;
}

/** Why a tab an agent opened stays, or when it closes: the one rule, read by the sweep below and by the list (open-list.ts). */
export type Fate = { stays: "running" | "watched" | "held" | "waiting"; closesAt?: never } | { closesAt: number; stays?: never };

export function createFate(ctx: TermCtx, watched: (terminalId: string) => boolean): (x: SessionRow) => Fate {
  const now = ctx.now();
  const ended = new Map(
    (ctx.db.all("SELECT terminal_id, ended_at FROM terminal_tab_use WHERE ended_at IS NOT NULL") as Array<{
      terminal_id: string;
      ended_at: number;
    }>).map((r) => [r.terminal_id, r.ended_at]),
  );
  return (x) => {
    if (x.state === "running") return { stays: "running" };
    const seen = looked.get(baseOf(ctx))?.get(x.terminalId);
    if ((seen !== undefined && now - seen < LOOKING_MS) || watched(x.terminalId)) return { stays: "watched" };
    if (holderOf(ctx.db, x.terminalId, now) !== null) return { stays: "held" };
    if (ctx.db.all("SELECT 1 FROM terminal_line_watches WHERE terminal_id = ?", x.terminalId).length > 0)
      return { stays: "waiting" };
    const end = ended.get(x.terminalId);
    const idle = x.lastActiveAt + IDLE_CLOSE_MS;
    return { closesAt: end === undefined ? idle : Math.min(idle, Math.max(end, x.lastActiveAt) + ENDED_CLOSE_MS) };
  };
}

export async function tidyTabs(ctx: TermCtx, act: TabActions): Promise<string[]> {
  ensure(ctx.db);
  const closed: string[] = [];
  // the tab as it stands now, and only if it is due: asked again after every wait, because a command may have started in it while another tab was closing
  const due = (terminalId: string): SessionRow | null => {
    const row = (ctx.db.all(`${AGENTS_TABS} AND s.terminal_id = ?`, terminalId) as Array<Record<string, unknown>>)[0];
    if (!row) return null;
    const x = sessionOf(row);
    const { closesAt } = createFate(ctx, act.watched)(x);
    return closesAt === undefined || closesAt > ctx.now() ? null : x;
  };
  for (const row of ctx.db.all(AGENTS_TABS) as Array<Record<string, unknown>>) {
    const id = sessionOf(row).terminalId;
    const first = due(id);
    if (!first || (await act.busy(first))) continue;
    const still = due(id);
    if (!still) continue;
    await act.close(still);
    closed.push(id);
  }
  return closed;
}
