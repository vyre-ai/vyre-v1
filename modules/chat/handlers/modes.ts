// Chat modes and the per-chat choice of model, effort and account (threads.set_mode, threads.agent.configure). The older plan switch (threads.set_plan_mode, g24a.ts) shares applyMode.
import { accountPick } from "../../../lib/account-pick.ts";
import { CHAT_MODES, agentsOf, agentsReplyInThreads, askerOf, codeOfMode, levelFrom, raise } from "../projections.ts";
import type { ChatCtx, ChatMode, ThreadRec } from "../projections.ts";
import { isOthersOwn } from "../../../lib/others-own.ts";
import { isOwnPress } from "../../../lib/trust.ts";
import { load, out, touch } from "./load.ts";
import { mayWorkWithoutAsking } from "./never.ts";

/** A person's own press at the top of a call: not an agent, not an outside agent working as its person, not something another capability, a schedule or a text set off. */
const pressed = (ctx: ChatCtx): boolean => isOwnPress(ctx) && (ctx.depth ?? 0) === 0 && ctx.forwarded !== true;

/** Switch how much the agents of a chat may do alone. Plan flipping on or off also says so on the older plan event, so a client that only knows plan mode keeps working. */
export function applyMode(ctx: ChatCtx, t: ThreadRec, mode: ChatMode): void {
  const by = askerOf(ctx);
  // Never ask belongs to who pressed it: a second person pressing it takes it over, and every other mode leaves nobody's name
  const neverBy = mode === "never" ? by : undefined;
  // what a person picks in this chat counts here: from now on it no longer follows the chat an agent started it from
  const own = pressed(ctx) && levelFrom(ctx.db, t.id) !== undefined;
  if (own) ctx.db.run("UPDATE chat_level_from SET own = 1 WHERE thread = ?", t.id);
  if (!own && mode === t.mode && neverBy === t.neverBy) return;
  touch(ctx, t.id, "modePlan = ?, neverBy = ?", codeOfMode(mode), neverBy ?? null);
  ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["mode"] });
  if ((mode === "plan") !== t.planMode)
    ctx.emit("thread.plan_mode_changed", t.id, { threadId: t.id, planMode: mode === "plan", by });
}

export async function setThreadMode(ctx: ChatCtx, input: { threadId: string; mode: ChatMode }) {
  const t = load(ctx, input.threadId);
  if (!CHAT_MODES.includes(input.mode)) raise(ctx, "validation.bad_input", "A chat runs Ask first, Auto, Never ask or Plan.");
  if (input.mode === "never" && !pressed(ctx))
    raise(ctx, "permission.role_lacks_permission", "Only a person can turn on Never ask, with their own press in the chat.", {
      reason: "press_only",
    });
  if (input.mode === "never" && !(await mayWorkWithoutAsking(ctx)))
    raise(ctx, "permission.role_lacks_permission", "Working without asking is switched off for this Space.", {
      reason: "off_for_space",
    });
  applyMode(ctx, t, input.mode);
  return out(ctx, t.id);
}

/**
 * Where agents answer in this chat: in the thread under the message that asked them (true), or in the chat itself (false). The person who may use the chat sets it; it keeps the main chat of a project or
 * channel readable. Only a chat or channel has the choice: a thread, a helper, an Ask pane and a Run have no thread to answer in.
 */
export async function setAgentReplies(ctx: ChatCtx, input: { threadId: string; inThreads: boolean }) {
  const t = load(ctx, input.threadId);
  if (t.kind !== "channel" && t.kind !== "chat")
    raise(ctx, "validation.bad_input", "Only a chat or a channel chooses where its agents reply.");
  if (typeof input.inThreads !== "boolean") raise(ctx, "validation.bad_input", "Say whether agents reply in threads.");
  // a thread of a project has no reply threads: nothing is written, and asking for them is refused
  if (t.projectId !== undefined) {
    if (input.inThreads) raise(ctx, "validation.bad_input", "A thread of a project has no reply threads. Its agents answer in the thread itself.");
    return out(ctx, t.id);
  }
  if (agentsReplyInThreads(t) !== input.inThreads || t.repliesIn === undefined) {
    touch(ctx, t.id, `"repliesIn" = ?`, input.inThreads ? 1 : 0);
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["repliesIn"] });
  }
  return out(ctx, t.id);
}

/** "Let Vyre pick who answers" for one chat, off until a person turns it on. Who may change the chat agents may change it, with their own press; never an agent. */
export async function setPickWho(ctx: ChatCtx, input: { threadId: string; on: boolean }) {
  const t = load(ctx, input.threadId);
  if (!pressed(ctx))
    raise(ctx, "permission.role_lacks_permission", "Only a person can choose whether Vyre picks who answers.", { reason: "press_only" });
  if (t.kind !== "channel" && t.kind !== "chat")
    raise(ctx, "validation.bad_input", "Only a chat or a channel can let Vyre pick who answers.");
  if (typeof input.on !== "boolean") raise(ctx, "validation.bad_input", "Say whether Vyre picks who answers.");
  if (t.closedAt !== undefined) raise(ctx, "validation.precondition_failed", "This chat is closed. Reopen it first.");
  const had = ctx.db.all("SELECT thread FROM chat_pick_who WHERE thread = ?", t.id).length > 0;
  if (had !== input.on) {
    if (input.on) ctx.db.run("INSERT INTO chat_pick_who (thread, person, at) VALUES (?, ?, ?)", t.id, askerOf(ctx), ctx.now());
    else ctx.db.run("DELETE FROM chat_pick_who WHERE thread = ?", t.id);
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["pickWhoAnswers"] });
  }
  return out(ctx, t.id);
}

const EFFORTS: readonly string[] = ["low", "medium", "high", "max"];
const HANDLE = /^#[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/;

/**
 * Pick the model, provider, effort or account an agent answers with. scope "chat" (default) changes this chat only: it is stored on the agent's row in the thread, which the engine reads before every
 * turn and the account resolver reads as the chat's account. scope "agent" also makes the model and account the agent's own default (agents.update, so the person must be allowed to edit the agent).
 * Somebody else's own Assistant or outside agent is theirs to set, not a colleague's: for them it does not exist.
 * A null clears a field back to the agent's default; an absent field is left alone.
 */
export async function configureAgent(
  ctx: ChatCtx,
  input: {
    threadId: string;
    agentId: string;
    model?: string | null;
    provider?: string | null;
    effort?: string | null;
    accountRef?: string | null;
    scope?: "chat" | "agent";
  },
) {
  const t = load(ctx, input.threadId);
  const scope = input.scope ?? "chat";
  if (scope !== "chat" && scope !== "agent") raise(ctx, "validation.bad_input", "The scope is chat or agent.");
  if (!input.agentId.startsWith("agt_"))
    raise(ctx, "validation.bad_input", "That is not an agent.", { agentId: input.agentId });
  if (!agentsOf(ctx.db, t.id).some((a) => a.agentId === input.agentId))
    raise(ctx, "validation.not_found", "That agent is not in this chat.");
  if (await isOthersOwn(ctx, input.agentId)) raise(ctx, "validation.not_found", "That agent does not exist.", { agentId: input.agentId });
  const text = (k: "model" | "provider" | "accountRef"): string | null | undefined => {
    const v = input[k];
    if (v === undefined || v === null) return v;
    if (typeof v !== "string" || v.trim() === "" || v.length > 200)
      raise(ctx, "validation.bad_input", `${k} is a short name.`, { field: k });
    return v.trim();
  };
  const model = text("model"),
    provider = text("provider"),
    accountRef = text("accountRef");
  const effort = input.effort;
  if (effort !== undefined && effort !== null && !EFFORTS.includes(effort))
    raise(ctx, "validation.bad_input", "Effort is low, medium, high or max.", { field: "effort" });
  const sets: Array<[string, string | null]> = [];
  if (model !== undefined) sets.push(["model", model]);
  if (provider !== undefined) sets.push(["provider", provider]);
  if (effort !== undefined) sets.push(["effort", effort]);
  if (accountRef !== undefined) sets.push(["accountRef", accountRef], ["accountPick", accountPick(ctx, accountRef)]);
  if (scope === "agent") {
    if (accountRef !== undefined && accountRef !== null && !HANDLE.test(accountRef))
      raise(ctx, "validation.bad_input", "An agent default account is a Vault name like #Team_Anthropic_Key.", {
        field: "accountRef",
      });
    const patch: Record<string, unknown> = {};
    if (model !== undefined) patch["model"] = model;
    if (accountRef !== undefined)
      Object.assign(
        patch,
        accountRef === null
          ? { accountPolicy: "asker", accountKey: null }
          : { accountPolicy: "key", accountKey: accountRef },
      );
    // The agent change goes first: when the person may not edit the agent, nothing in this chat changes either.
    if (Object.keys(patch).length > 0) {
      if (!ctx.call) raise(ctx, "internal.unavailable", "Changing an agent is not available here.");
      await ctx.call("agents.update", { agentId: input.agentId, patch });
    }
  }
  if (sets.length > 0) {
    ctx.db.run(
      `UPDATE chat_thread_agent SET ${sets.map(([k]) => `"${k}" = ?`).join(", ")}, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND deleted_at IS NULL`,
      ...sets.map(([, v]) => v),
      ctx.now(),
      t.id,
      input.agentId,
    );
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["agents"] });
  }
  return out(ctx, t.id);
}

export const modesHandlers = {
  "threads.set_mode": setThreadMode,
  "threads.agent.configure": configureAgent,
  "threads.set_agent_replies": setAgentReplies,
  "threads.set_pick_who": setPickWho,
};
