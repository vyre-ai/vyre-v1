// Never ask inside the chat module (design part 28): a question or a plan of the agent never stops it. No card, no task: the words stay in the chat as the agent's own line, the log says it was not asked,
// and the agent is told to go on. The Space's switch "Agents may work without asking" ends every Never ask chat at once.
import { WORK_WITHOUT_ASKING } from "../../../lib/chat-mode.ts";
import { codeOfMode, ensure, inheritedMode, insertMessage, threadBy, threadsUp } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { deliver } from "./post.ts";
import { touch } from "./load.ts";

/** Is this an agent at work in a chat that stands on Never ask for the person it acts for? Read live, from the chat, everything above it and the Space's switch, like the door does. */
export const neverAsks = async (ctx: ChatCtx, t: ThreadRec): Promise<boolean> =>
  ctx.principal.kind === "agent" &&
  ctx.actingFor !== undefined &&
  inheritedMode(ctx.db, t, ctx.actingFor).mode === "never" &&
  (await mayWorkWithoutAsking(ctx));

const KEPT = {
  answer: {
    line: "A question for later. I decide this myself for now:",
    reason: "Not asked: this chat is on Never ask. The question is kept in the chat for later. Decide it yourself, or go on with another part.",
  },
  command: {
    line: "A command for you, for later:",
    reason: "Not asked: this chat is on Never ask. The command did not run. It is kept in the chat for the person to run later. Go on with what does not need it.",
  },
  plan: {
    line: "My plan. I go on without waiting for a yes:",
    reason: "Not sent for approval: this chat is on Never ask. The plan is kept in the chat. Go on with the work.",
  },
} as const;

/** Keep what the agent would have asked, and say why nobody was asked. */
export async function keepForLater(
  ctx: ChatCtx,
  t: ThreadRec,
  what: keyof typeof KEPT,
  words: string,
): Promise<{ messageId: string; notAsked: string }> {
  const m = insertMessage(ctx, t.id, { author: ctx.principal.id, kind: "agent", body: `${KEPT[what].line}\n\n${words}` });
  deliver(ctx, t, m, [], { kind: "agent", id: ctx.principal.id }, { notify: false, copy: true });
  try {
    // which chat and what kind, never the words: admins read this log, and the chat may be private
    await ctx.call?.("audit.append", {
      action: `never_ask:${what}`,
      class: "deny",
      resource: { type: "thread", id: t.id },
      ...(ctx.actingFor !== undefined ? { onBehalfOf: { kind: "person", id: ctx.actingFor } } : {}),
      detail: { messageId: m.id },
    });
  } catch (e) {
    ctx.log.warn("a question that was not asked is missing in the log; its words are in the chat", {
      threadId: t.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  // a question and a command are the person's to look at later; a plan is not, the agent carries it out
  if (what !== "plan")
    try {
      await ctx.call?.("gate.left.add", { what, threads: threadsUp(ctx.db, t), messageId: m.id, input: words });
    } catch (e) {
      ctx.log.warn("a question that was not asked is missing on the person's list; its words are in the chat", {
        threadId: t.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  return { messageId: m.id, notAsked: KEPT[what].reason };
}

/** May agents work without asking in this Space? What can not be read counts as no. */
export async function mayWorkWithoutAsking(ctx: ChatCtx): Promise<boolean> {
  try {
    const r = (await ctx.call?.("settings.get", { key: WORK_WITHOUT_ASKING })) as { row?: { value?: unknown } } | undefined;
    return r?.row?.value === true;
  } catch (e) {
    ctx.log.warn("the Space's switch for Never ask could not be read, so it stays off", {
      error: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
}

/** The Space switched it off: every chat on Never ask becomes Auto. The door reads the switch itself, so this only brings what people see in line. Switching it on again brings nothing back. */
export function onNeverSwitch(
  ctx: ChatCtx,
  event: { payload: { key?: string; scope?: string; after?: unknown; by?: string } },
): string[] {
  const p = event.payload;
  if (p.key !== WORK_WITHOUT_ASKING || p.scope !== "space" || p.after === true) return [];
  ensure(ctx.db);
  const ids = (
    ctx.db.all("SELECT id FROM chat_thread WHERE modePlan = ? AND deleted_at IS NULL", codeOfMode("never")) as { id: string }[]
  ).map((r) => r.id);
  for (const id of ids) {
    touch(ctx, id, "modePlan = ?, neverBy = NULL", codeOfMode("auto"));
    ctx.emit("thread.updated", id, { threadId: id, fields: ["mode"] });
    // a thread under a chat follows it silently: the line belongs to the chat people read
    if (threadBy(ctx.db, id)?.parentThreadId === undefined)
      insertMessage(ctx, id, {
        author: p.by ?? ctx.principal.id,
        kind: "system",
        body: "This chat is now on Auto. Working without asking was switched off for this Space.",
      });
  }
  return ids;
}
