// An automation's keeper says that it failed, in one line (2.0, part 18; lead 22 Dec). The line is the agent's own message, so a reply to it starts a thread with that agent for the repair.
// Where: a shared one made in a chat of a project, in that project's main chat, when everyone seated there may see the automation. Every other one only in its owner's own main chat with the keeper.
import { runFailureClause } from "../../../lib/words/failure.ts";
import { insertMessage, membersOf, threadBy } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { mainWith } from "./agent-main.ts";
import { quotedName } from "./departures.ts";
import { deliver } from "./post.ts";
import { projectMain } from "./project-main.ts";

export interface Trouble {
  automationId: string;
  name: string;
  ownerId: string;
  shared: boolean;
  code: string;
  message?: string;
  /** How many times in a row; said at the first and at the third. */
  failures?: number;
  agentId?: string;
  madeIn?: string;
}
/** A planned time passed without a run (automation.time_missed). */
export type TimeMissed = Pick<Trouble, "automationId" | "name" | "ownerId" | "shared" | "agentId" | "madeIn"> & { reason: string; why: string };
type About = Omit<TimeMissed, "reason" | "why">;

const may = (ctx: ChatCtx, people: readonly string[], type: "agent" | "automation", id: string): boolean =>
  ctx.mayAll?.(people, { perm: null, level: "view" }, { type, id }) === true;

/** The agent who answers for it, else the owner's Assistant: there is always one to say it, and never one the owner cannot open. */
async function keeper(ctx: ChatCtx, t: About): Promise<{ id: string; name: string } | null> {
  let id = t.agentId !== undefined && may(ctx, [t.ownerId], "agent", t.agentId) ? t.agentId : undefined;
  id ??= ((await ctx.call!("agents.assistant_of", { personId: t.ownerId })) as { agentId?: string } | null)?.agentId;
  if (id === undefined) return null;
  // An Assistant is private to its owner, so the host is refused its name. The name only titles a new chat, so a plain one stands in.
  const got = (await ctx.call!("agents.get", { agentId: id }).catch(() => null)) as { agent?: { name?: string } } | null;
  return { id, name: got?.agent?.name || "Assistant" };
}

function projectChat(ctx: ChatCtx, t: About): ThreadRec | null {
  const made = t.shared && t.madeIn !== undefined ? threadBy(ctx.db, t.madeIn) : null;
  const main = made?.projectId === undefined ? null : projectMain(ctx.db, made.projectId);
  if (!main) return null;
  const people = membersOf(ctx.db, main.id).filter((m) => m.startsWith("usr_"));
  return people.length > 0 && may(ctx, people, "automation", t.automationId) ? main : null;
}

export async function onAutomationTrouble(ctx: ChatCtx, event: { payload: Trouble }): Promise<void> {
  const t = event.payload;
  const again = (t.failures ?? 1) > 1 ? ` That is ${t.failures} times in a row.` : "";
  await say(ctx, t, `I could not finish ${quotedName(t.name)}: ${runFailureClause(t.code || undefined, t.message)}.${again} It is still on, and tries again the next time it starts.`);
}

export async function onTimeMissed(ctx: ChatCtx, event: { payload: TimeMissed }): Promise<void> {
  const t = event.payload;
  const name = quotedName(t.name);
  await say(
    ctx,
    t,
    t.reason === "unreadable"
      ? `I cannot run ${name}: ${t.why}. It is on, but it does not start until its time is set again.`
      : `I did not run ${name} at its planned time, because ${t.why}. It is still on.`,
  );
}

async function say(ctx: ChatCtx, t: About, body: string): Promise<void> {
  const agent = await keeper(ctx, t);
  if (!agent) return;
  const home = projectChat(ctx, t) ?? mainWith(ctx, t.ownerId, agent.id, agent.name);
  const line = insertMessage(ctx, home.id, {
    author: agent.id,
    kind: "agent",
    body,
  });
  // for reading, not for answering: no agent is woken, and Needs you already carries the alert
  deliver(ctx, home, line, [], { kind: "agent", id: agent.id }, { notify: false, copy: true });
}
