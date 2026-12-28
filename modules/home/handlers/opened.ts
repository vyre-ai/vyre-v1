// Opening a chat or a project marks its main chat read and viewing on the server in one write, so the screen does not cascade refreshes.
import { raise } from "../projections.ts";
import type { HomeCtx } from "../projections.ts";

const rec = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export async function opened(ctx: HomeCtx, rawInput: unknown): Promise<unknown> {
  if (!ctx.call) raise(ctx, "internal.unavailable", "home.opened needs the capability caller");
  const call = ctx.call;
  const inp = rec(rawInput);
  const rawUpto = inp.upto;
  if (rawUpto !== undefined && (typeof rawUpto !== "number" || !Number.isInteger(rawUpto) || rawUpto < 0))
    raise(ctx, "validation.bad_input", "A message sequence number is a whole number from 0.");
  const upto = typeof rawUpto === "number" ? rawUpto : null;
  let threadId = str(inp.threadId);
  const projectId = str(inp.projectId);
  if (!threadId && projectId) {
    const projectRaw = await call("projects.get", { projectId }).catch(() => null);
    const channelId = str(rec(rec(projectRaw).project).channelId);
    if (channelId) {
      const channelRaw = await call("channels.get", { channelId }).catch(() => null);
      threadId = str(rec(rec(channelRaw).channel).mainThreadId);
    }
  }
  if (!threadId) return { ok: false };
  const writes = await Promise.allSettled([
    call("threads.mark_read", upto === null ? { threadId } : { threadId, upto }),
    call("sites.chat_viewing", { threadId }),
  ]);
  return { ok: writes.every((w) => w.status === "fulfilled"), threadId };
}
