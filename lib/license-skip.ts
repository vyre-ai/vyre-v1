// A Space with no active license runs no automation and no routine (kernel/src/license/rule.ts). The seams that start them by themselves ask here first:
// nothing is started, and the owner gets ONE item in Needs you for this lapse, however many times something would have run. Renewing closes it.
// The calls go out as the server itself, the only caller the license rule lets write then, and every word of the item is fixed.
import { TERMS } from "./words/terms.ts";

/** What the two seams hand in: the module's own ctx. */
export interface SkipCtx {
  call?: ((cap: string, input: unknown) => Promise<unknown>) | undefined;
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void } | undefined;
}

const SOURCE = "license-skipped:";
const OPEN = ["todo", "doing", "in_review", "awaiting_approval"];
const PAGE = 200;

interface Listed {
  tasks?: Array<{ id: string; source?: { id?: string } }>;
  next?: string;
}

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Null when work may run. Otherwise a name for this lapse (the end date of the license that ran out), so the next lapse is told again. */
async function lapseOf(ctx: SkipCtx): Promise<string | null> {
  if (!ctx.call) return null;
  try {
    const s = (await ctx.call("license.status", {})) as { state?: string; expiresAt?: number | null } | null;
    return s?.state === "none" || s?.state === "lapsed" ? String(s.expiresAt ?? "none") : null;
  } catch (e) {
    // not knowing changes nothing here: the door still refuses what the license does not cover
    ctx.log?.warn("the license state could not be read", { error: why(e) });
    return null;
  }
}

async function listed(ctx: SkipCtx, filter: Record<string, unknown>): Promise<NonNullable<Listed["tasks"]>> {
  const all: NonNullable<Listed["tasks"]> = [];
  let cursor: string | undefined;
  do {
    const page = (await ctx.call!("tasks.list", { scope: "all", kinds: ["unblock"], limit: PAGE, ...filter, ...(cursor ? { cursor } : {}) })) as Listed;
    all.push(...(page.tasks ?? []));
    cursor = page.next;
  } while (cursor);
  return all;
}

/** Make the item unless this person already has one for this lapse, open or closed. */
async function tell(ctx: SkipCtx, ownerId: string, lapse: string): Promise<void> {
  const source = `${SOURCE}${lapse}`;
  try {
    const had = await listed(ctx, { assignee: { kind: "person", id: ownerId }, sourceId: source });
    if (had.some((t) => t.source?.id === source)) return;
    await ctx.call!("tasks.create", {
      kind: "unblock",
      title: "Automations and reminders are not running",
      summary: "This Space has no active Vyre license, so your automations and reminders are not running. They start again once a license is entered in Settings. Runs missed until then are skipped.",
      why: "Without an active license nothing runs by itself.",
      assigned: { kind: "person", id: ownerId },
      source: { kind: "manual", id: source },
      actions: [{ key: "cannot", label: TERMS.later.screen, note: "optional" }],
      idempotencyKey: `${source}:${ownerId}`,
    });
  } catch (e) {
    ctx.log?.warn("the Needs-you item about the license could not be made", { error: why(e) });
  }
}

/** True when this must not start now because of the license; its owner has then been told. */
export async function skipForLicense(ctx: SkipCtx, ownerId: string): Promise<boolean> {
  const lapse = await lapseOf(ctx);
  if (lapse === null) return false;
  await tell(ctx, ownerId, lapse);
  return true;
}

/** The license is active again: close what is still open. */
export async function closeLicenseItems(ctx: SkipCtx): Promise<number> {
  if (!ctx.call || (await lapseOf(ctx)) !== null) return 0;
  let n = 0;
  for (const t of await listed(ctx, { states: OPEN })) {
    if (!t.source?.id?.startsWith(SOURCE)) continue;
    await ctx.call("tasks.withdraw", { taskId: t.id, note: "The license is active again." });
    n += 1;
  }
  return n;
}
