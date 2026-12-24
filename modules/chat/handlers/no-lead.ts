// A project chat that nobody leads must not swallow a message (2.0, DESIGN-AGENTS-2.0 part 5). When a person writes there and names nobody, and no agent would answer, the writer's own Assistant takes it:
// it is named on the message and joins the chat as a listener. When the project has a lead who is not in this thread yet, that lead comes in and answers. With no Assistant nothing is added, and the screen says nobody leads the project (apps/app/src/places/chats/conversation/askagent.ts).
// An agent that is one person's own (their Assistant) can answer nobody else, so it does not lead a project's chat: projects made before this rule had their maker's Assistant as the lead, and it steps back to
// listening the first time somebody else writes. From then on each writer has their own.
import { route } from "../../../lib/route.ts";
import type { RouteMention } from "../../../lib/route.ts";
import { addAgent, agentsModuleSays, agentsOf } from "../projections.ts";
import type { AgentRec, ChatCtx, ThreadRec } from "../projections.ts";
import { setMode } from "./g24a.ts";
import { chainOf, rootOf } from "./may-read.ts";
import { projectMain } from "./project-main.ts";

const PROJECT_CHATS: ReadonlySet<string> = new Set(["channel", "chat", "thread"]);

/** The project's lead leads this thread too, with the model and account it has in the main chat. */
function bringLead(ctx: ChatCtx, threadId: string, lead: AgentRec, by: string): void {
  const { agentId, model, provider, effort, accountRef } = lead;
  if (agentsOf(ctx.db, threadId).some((a) => a.agentId === agentId)) setMode(ctx, threadId, agentId, "lead");
  else addAgent(ctx, threadId, { agentId, mode: "lead", model, provider, effort, accountRef, addedBy: by });
  ctx.emit("agent.engaged", threadId, { threadId, agentId, mode: "lead", by });
}

/** The lead of a chat, when the writer can be answered by it. One that is another person's own steps back to listening, and nobody leads. */
async function leadFor(ctx: ChatCtx, threadId: string): Promise<AgentRec | undefined> {
  const lead = agentsOf(ctx.db, threadId).find((a) => a.mode === "lead");
  if (!lead || (await agentsModuleSays(ctx, lead.agentId)) !== "private") return lead;
  setMode(ctx, threadId, lead.agentId, "listen");
  ctx.emit("agent.engaged", threadId, { threadId, agentId: lead.agentId, mode: "listen", by: ctx.principal.id });
  return undefined;
}

export async function writersAssistantWhenNobodyLeads(
  ctx: ChatCtx,
  thread: ThreadRec,
  said: { text: string; mentions: readonly RouteMention[]; replyToPerson: string | undefined },
): Promise<RouteMention | undefined> {
  const writer = ctx.principal;
  if (writer.kind !== "person" || !PROJECT_CHATS.has(thread.kind)) return undefined;
  const root = rootOf(ctx, thread);
  if (thread.projectId === undefined && root.projectId === undefined) return undefined;
  // only who is in this very thread answers in it: an agent of the chat above it does not (the engine routes on the same list)
  const here = agentsOf(ctx.db, thread.id);
  const would = route(
    { agents: here.map((a) => ({ id: a.agentId, mode: a.mode })), kind: thread.kind },
    { author: { kind: "person", id: writer.id }, ...said },
  );
  if (would.reason !== "no_lead" && would.reason !== "lead") return undefined;
  // somebody leads it: they answer, or keep quiet by their own settings
  if (await leadFor(ctx, thread.id)) return undefined;
  // a chat's one agent answers without leading, when the writer may use it
  const [alone] = would.reason === "lead" ? would.responders : [];
  if (alone !== undefined && (await agentsModuleSays(ctx, alone)) !== "private") return undefined;
  // the project has a lead who never came into this thread, because it is older than the lead: they come in now, and lead it
  // (never into a chat for chosen people: who is in that one is theirs to say)
  const open = (root.kind !== "chat" || root.reach === "project") && !chainOf(ctx, thread).some((t) => t.reach === "people");
  const main = open ? projectMain(ctx.db, (thread.projectId ?? root.projectId)!) : null;
  const lead = main ? await leadFor(ctx, main.id) : undefined;
  if (lead) {
    if (lead.quiet !== true) bringLead(ctx, thread.id, lead, writer.id);
    return undefined;
  }
  let agentId: string | undefined;
  try {
    agentId = ((await ctx.call!("agents.assistant_of", { personId: writer.id })) as { agentId?: string }).agentId;
  } catch (e) {
    // the message is what matters: it is kept, and the screen says nobody will answer
    ctx.log.warn("chat could not ask for the writer's Assistant", {
      traceId: ctx.trace.traceId,
      threadId: thread.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return undefined;
  }
  if (agentId === undefined) return undefined;
  if (!here.some((a) => a.agentId === agentId)) {
    addAgent(ctx, thread.id, { agentId, mode: "listen", addedBy: writer.id });
    ctx.emit("agent.engaged", thread.id, { threadId: thread.id, agentId, mode: "listen", by: writer.id });
  }
  return { kind: "agent", id: agentId };
}
