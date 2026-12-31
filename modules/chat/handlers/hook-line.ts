// The quiet line a hook leaves in a chat (lane l-hooks): "Assistant added a hook in this chat: before any email, check the address is in Contacts", and "A hook stopped this: <reason>". One quiet line per
// change or block, carrying one `hook` block with the data an app draws it from. Written by the hooks module only; nothing in it routes to an agent or wakes one.
import {
  insertMessage,
  lastMessages,
  messageBy,
  mintId,
  patchBlockInMessage,
  threadBy,
  raise,
} from "../projections.ts";
import { HOST_SERVICE, isForwarded, isHostOwnService } from "../../../lib/trust.ts";
import { messageAsMe } from "./floor.ts";
import type { ChatCtx } from "../projections.ts";
import { canSpeak } from "./may-read.ts";

export interface HookLineInput {
  threadId: string;
  body: string;
  kind: "added" | "changed" | "removed" | "paused" | "resumed" | "blocked" | "failed" | "allowed" | "asked";
  hookId?: string;
  scope?: string;
  by?: string;
  byKind?: "admin" | "person" | "agent";
  reason?: string;
  tool?: string;
  subject?: string;
  agentId?: string;
  next?: Array<{ label: string; ask: string }>;
}

/** A hook line says who allowed or stopped what, so only Vyre writes or answers one: its own services, or the hooks module from inside its own capability (by module id: an installed app may pick the name "hooks.x"). */
function onlyHooks(ctx: ChatCtx): void {
  const fromHooks = !isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerModule === "hooks";
  if (!fromHooks && !isHostOwnService(ctx.principal)) raise(ctx, "permission.no_grant", "Only Vyre writes this line.");
}

export function hookLine(ctx: ChatCtx, input: HookLineInput): { messageId: string } {
  onlyHooks(ctx);
  const t = threadBy(ctx.db, input.threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const body = input.body.replace(/\s+/g, " ").trim().slice(0, 400);
  if (body === "") raise(ctx, "validation.bad_input", "Say what happened to the hook.");
  const data: Record<string, unknown> = { threadId: t.id, kind: input.kind, line: body };
  for (const k of ["hookId", "scope", "by", "byKind"] as const) if (input[k] !== undefined) data[k] = input[k];
  if (input.reason !== undefined) data["reason"] = input.reason.slice(0, 300);
  if (input.tool !== undefined) data["tool"] = input.tool.slice(0, 80);
  if (input.agentId !== undefined) data["agentId"] = input.agentId;
  if (input.next !== undefined) data["next"] = input.next.slice(0, 2);
  if (input.subject !== undefined) data["subject"] = input.subject.slice(0, 200);
  const m = insertMessage(ctx, t.id, {
    author: ctx.principal.id,
    kind: "quiet",
    body,
    blocks: [{ type: "hook", v: 1, id: mintId("blk", ctx.now()), data, state: "done", traceId: ctx.trace.traceId }],
  });
  return { messageId: m.id };
}
/** A stop line answered: its hook block says how and by whom, so it stays answered after a reload, for everyone in the chat. */
export function hookLineResolve(
  ctx: ChatCtx,
  input: {
    threadId: string;
    messageId: string;
    resolution: "allowed" | "always" | "denied";
    by: string;
    what?: string;
  },
): { ok: boolean } {
  onlyHooks(ctx);
  const t = threadBy(ctx.db, input.threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const m = messageAsMe(ctx, input.messageId);
  const b = m && m.thread === t.id ? m.blocks.find((x) => x["type"] === "hook") : undefined;
  if (!m || !b) raise(ctx, "validation.not_found", "That line is not in this chat.");
  patchBlockInMessage(ctx.db, m.id, String(b["id"]), (x) => ({
    ...x,
    data: {
      ...(x["data"] as Record<string, unknown>),
      resolved: input.resolution,
      resolvedBy: input.by,
      ...(input.what ? { resolvedWhat: input.what.slice(0, 200) } : {}),
    },
  }));
  return { ok: true };
}
/** Vyre's own line when a project's live board could not be shown. It is nobody's message: fixed words, under Vyre's name, and it wakes no agent, so nothing runs as whoever happened to be looking. */
export function boardLine(ctx: ChatCtx, input: { threadId: string }): { messageId: string } {
  const fromProjects = !isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerModule === "projects";
  if (!fromProjects && !isHostOwnService(ctx.principal)) raise(ctx, "permission.no_grant", "Only Vyre writes this line.");
  const t = threadBy(ctx.db, input.threadId);
  if (!t) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const m = insertMessage(ctx, t.id, { author: HOST_SERVICE, kind: "quiet", body: "The live board could not be shown. Everybody sees the plain plan until it is drawn again." });
  return { messageId: m.id };
}
export const hookLineHandlers = {
  "chat.board_line": boardLine,
  "chat.hook_line": (ctx: ChatCtx, input: HookLineInput) => hookLine(ctx, input),
  "chat.hook_resolve": (ctx: ChatCtx, input: Parameters<typeof hookLineResolve>[1]) => hookLineResolve(ctx, input),
};

export interface CrewLineInput {
  threadId: string;
  jobId: string;
}

/**
 * The quiet line after a teammate's branch lands ("Merged crew/ember-1 into main · +2 -0"). Quiet lines read as the system's word, so nobody passes the text: it is built here from the job's own merge record
 * (engine.crew.list), only for a job that is merged, only for the person who merged it, and once per job. Nothing in it wakes an agent.
 */
export async function crewLine(ctx: ChatCtx, input: CrewLineInput): Promise<{ messageId: string }> {
  const t = threadBy(ctx.db, input.threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const list = (await ctx.call("engine.crew.list", { threadId: t.id })) as {
    jobs: Array<{
      jobId: string;
      branch: string;
      base: string;
      state: string;
      result?: { merged?: { by?: string; added?: number; deleted?: number } };
    }>;
  };
  const job = list.jobs.find((j) => j.jobId === input.jobId);
  const merged = job?.result?.merged;
  if (!job || job.state !== "merged" || !merged)
    raise(ctx, "validation.precondition_failed", "That work has not been merged.");
  if (merged.by !== ctx.principal.id)
    raise(ctx, "permission.no_grant", "Only the person who merged it can leave this line.");
  const mark = (b: { type?: string; data?: Record<string, unknown> }): boolean =>
    (b.type === "result_card" || b.type === "crew_line") && b.data?.["jobId"] === input.jobId;
  const seen = lastMessages(ctx.db, t.id, 200).find((m) => m.blocks.some(mark));
  if (seen) return { messageId: seen.id };
  const body = `Merged ${job.branch} into ${job.base} · +${merged.added ?? 0} -${merged.deleted ?? 0}`;
  const m = insertMessage(ctx, t.id, {
    author: ctx.principal.id,
    kind: "quiet",
    body,
    blocks: [
      {
        type: "result_card",
        v: 1,
        id: mintId("blk", ctx.now()),
        data: {
          jobId: input.jobId,
          title: `Merged ${job.branch} into ${job.base}`,
          body: `+${merged.added ?? 0} -${merged.deleted ?? 0}`,
        },
        state: "done",
        traceId: ctx.trace.traceId,
      },
    ],
  });
  return { messageId: m.id };
}
/** When the Space's AI rule stops a reply in a chat the agent may not write in, Vyre itself says why, so nobody waits in silence. Vyre's own services only: a person, an agent, or an automation, form or site somebody made cannot speak as Vyre. */
export function ruleLine(
  ctx: ChatCtx,
  input: { threadId: string; body: string; turn?: { turnId: string; code: string; fix?: string; ask?: string; askName?: string } },
): { messageId: string } {
  if (!isHostOwnService(ctx.principal)) raise(ctx, "permission.no_grant", "Only Vyre writes this line.");
  const t = threadBy(ctx.db, input.threadId);
  if (!t) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  const body = input.body.slice(0, 400);
  const said = input.turn ? saidAlready(ctx, t.id, body) : undefined;
  if (said && input.turn) {
    // the same reason again with no answer in between: one line, and its Try again stands for the newest message
    patchBlockInMessage(ctx.db, said.messageId, said.blockId, (b) => ({ ...b, data: { state: "failed", ...input.turn, detail: body } }));
    return { messageId: said.messageId };
  }
  // the turn it stands for, so a screen can offer the way out: `fix` is the one person who can (a button for the license), `ask` is who everybody else can ask
  const blocks = input.turn
    ? [{ type: "turn_status", v: 1, id: mintId("blk", ctx.now()), data: { state: "failed", ...input.turn, detail: body }, state: "done" as const, traceId: ctx.trace.traceId }]
    : undefined;
  const m = insertMessage(ctx, t.id, { author: ctx.principal.id, kind: "system", body, ...(blocks ? { blocks } : {}) });
  return { messageId: m.id };
}
/** Vyre's last line in the chat when it says exactly this and no agent has answered since. */
function saidAlready(ctx: ChatCtx, threadId: string, body: string): { messageId: string; blockId: string } | undefined {
  for (const m of lastMessages(ctx.db, threadId, 50).reverse()) {
    if (m.author.startsWith("agt_")) return undefined;
    if (m.kind !== "system") continue;
    const b = m.body === body ? m.blocks.find((x) => x["type"] === "turn_status") : undefined;
    return b ? { messageId: m.id, blockId: String(b["id"]) } : undefined;
  }
  return undefined;
}
export const crewLineHandlers = {
  "chat.rule_line": (ctx: ChatCtx, input: Parameters<typeof ruleLine>[1]) => ruleLine(ctx, input), "chat.crew_line": (ctx: ChatCtx, input: CrewLineInput) => crewLine(ctx, input) };
