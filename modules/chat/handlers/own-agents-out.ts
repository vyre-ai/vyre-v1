// @reads /modules/chat/migrations/0001_chat.sql
// Somebody who is taken out of a channel or a project, or leaves it, takes along the agents that are theirs and that they brought in, from its main chat and every thread under it (26 Dec 2026). Otherwise their
// agent stays and goes on hearing the others. What stays: the agent that leads the main chat, one somebody else brought in or owns, and one made for this chat, which belongs to the chat.
// One of theirs that stays no longer leads or speaks unasked: they can still change its orders, so it answers only when it is named, and the chat says so. In a side chat even one that only listens answers
// everybody when it is the only agent there (lib/route.ts), so from those it goes, and whoever is there may add it again.
// Somebody who leaves the Space hands their agents on to another person (departures.ts), so theirs stay with that person.
import { agentsOf, ensure, isMember, threadBy } from "../projections.ts";
import type { AgentRec, ChatCtx, ThreadRec } from "../projections.ts";
import { agentOutOfThreads } from "./channel-agent-out.ts";
import { referenceLine } from "./continue.ts";
import { asPerson, canSpeak, chainOf } from "./may-read.ts";
import { nameOf } from "./notify.ts";
import { familyOf } from "./owned.ts";

const gone = (e: unknown): boolean => (e as { error?: { code?: string } } | null)?.error?.code === "validation.not_found";

/** Somebody who is suspended can come back, so they count as here: only who was removed hands their agents on (departures.ts). */
async function stillInSpace(ctx: ChatCtx, person: string): Promise<boolean> {
  try {
    const r = (await ctx.call!("access.principals.get", { principal: { kind: "person", id: person } })) as { principal?: { status?: string } };
    return r.principal?.status !== "removed";
  } catch (e) {
    if (gone(e)) return false;
    throw e;
  }
}

/** Asked as the server, which sees no agents: an agent that is gone has no line. */
async function ownerOf(ctx: ChatCtx, agentId: string): Promise<string | undefined> {
  const { line } = (await ctx.call!("agents.line", { agentId })) as { line?: { id: string; ownerId: string }[] };
  return line?.find((a) => a.id === agentId)?.ownerId;
}

/** Every place in these threads where the agent leads or speaks without being named: there it waits to be named. */
async function waitsToBeNamed(ctx: ChatCtx, main: string, person: string, agentId: string, family: readonly string[]): Promise<void> {
  const [who, agent] = await Promise.all([nameOf(ctx, person), nameOf(ctx, agentId)]);
  if (isMember(ctx.db, main, person)) return;
  const changed = family.filter((thread) => agentsOf(ctx.db, thread).some((a) => a.agentId === agentId && a.owned !== true && speaksUnasked(a)));
  for (const thread of changed) {
    ctx.db.run(
      `UPDATE chat_thread_agent SET "mode" = 'listen', "respond" = NULL, "watches" = 0, "version" = "version" + 1, "updated_at" = ? WHERE "thread" = ? AND "agentId" = ? AND "deleted_at" IS NULL`,
      ctx.now(),
      thread,
      agentId,
    );
    ctx.emit("agent.engaged", thread, { threadId: thread, agentId, mode: "listen", by: ctx.principal.id });
    ctx.emit("thread.updated", thread, { threadId: thread, fields: ["agents"] });
  }
  // one line, in the chat people read; in the threads only when nothing changed there
  for (const thread of changed.includes(main) ? [main] : changed) {
    const t = threadBy(ctx.db, thread);
    if (t) referenceLine(ctx, t, `${who} is no longer here, so ${agent} answers only when somebody names it.`);
  }
}
/** The main chat and every thread under it, and for a project also the chats that are open to the whole project: they stand beside the main one, not under it. */
function heardBy(ctx: ChatCtx, main: ThreadRec): string[] {
  const beside =
    main.projectId === undefined
      ? []
      : (ctx.db.all(
          `SELECT "id" FROM chat_thread WHERE "projectId" = ? AND "kind" = 'chat' AND "parentThreadId" IS NULL AND COALESCE("reach", 'project') = 'project' AND "deleted_at" IS NULL`,
          main.projectId,
        ) as Array<{ id: string }>);
  return [...new Set([main.id, ...beside.map((r) => r.id)].flatMap((id) => familyOf(ctx, id)))];
}
/** A chat for chosen people that this person is one of, and can still open, stays theirs, and so does what their agents do there. */
function stillIn(ctx: ChatCtx, thread: string, person: string): boolean {
  const t = threadBy(ctx.db, thread);
  return t !== null && chainOf(ctx, t).some((c) => c.reach === "people" && isMember(ctx.db, c.id, person)) && canSpeak(asPerson(ctx, person), t);
}
/** The kinds of chat where the only agent answers without being named, also when it is set to listen (lib/route.ts). */
const answersAlone = (ctx: ChatCtx, thread: string): boolean => ["chat", "ask"].includes(threadBy(ctx.db, thread)?.kind ?? "");
const sitsIn = (ctx: ChatCtx, thread: string, agentId: string): boolean => agentsOf(ctx.db, thread).some((a) => a.agentId === agentId && a.owned !== true);

/** Out of the side chats; each one says so, because whoever is there may have been working with it. */
async function outOfSideChats(ctx: ChatCtx, channel: { id: string; mainThread: string }, person: string, agentId: string, chats: readonly string[]): Promise<void> {
  if (chats.length === 0) return;
  const [who, agent] = await Promise.all([nameOf(ctx, person), nameOf(ctx, agentId)]);
  if (isMember(ctx.db, channel.mainThread, person)) return;
  await agentOutOfThreads(ctx, channel, agentId, chats);
  for (const id of chats) {
    const t = threadBy(ctx.db, id);
    if (t) referenceLine(ctx, t, `${who} is no longer here, so ${agent} left this chat too.`);
  }
}
const speaksUnasked = (a: AgentRec): boolean => a.mode === "lead" || a.watches === true || (a.when !== undefined && a.when !== "always");

export async function onOwnerOut(ctx: ChatCtx, event: { payload: Record<string, unknown> }): Promise<void> {
  ensure(ctx.db);
  const person = String(event.payload["personId"] ?? "");
  const main = threadBy(ctx.db, String(event.payload["threadId"] ?? ""));
  // a thread under a channel is not the channel: leaving one takes nobody out of it
  if (!ctx.call || !person.startsWith("usr_") || !main || main.channelId === undefined || main.parentThreadId !== undefined) return;
  const channel = { id: main.channelId, mainThread: main.id };
  const family = heardBy(ctx, main).filter((id) => !stillIn(ctx, id, person));
  const brought = new Set(
    (
      ctx.db.all(
        `SELECT "agentId" FROM chat_thread_agent WHERE "thread" IN (${family.map(() => "?").join(", ")}) AND "addedBy" = ? AND COALESCE("owned", 0) = 0 AND "deleted_at" IS NULL`,
        ...family,
        person,
      ) as Array<{ agentId: string }>
    ).map((r) => r.agentId),
  );
  for (const a of agentsOf(ctx.db, main.id)) if (a.mode === "lead") brought.delete(a.agentId);
  const speaking = new Set(family.flatMap((t) => agentsOf(ctx.db, t).filter((a) => a.owned !== true && (speaksUnasked(a) || answersAlone(ctx, t))).map((a) => a.agentId)));
  const theirs = new Set([...brought, ...speaking]);
  if (theirs.size === 0 || !(await stillInSpace(ctx, person))) return;
  for (const agentId of theirs) {
    if ((await ownerOf(ctx, agentId)) !== person) continue;
    // let in again meanwhile: nothing goes
    if (isMember(ctx.db, main.id, person)) return;
    if (brought.has(agentId)) await agentOutOfThreads(ctx, channel, agentId, family);
    else {
      await outOfSideChats(ctx, channel, person, agentId, family.filter((t) => answersAlone(ctx, t) && sitsIn(ctx, t, agentId)));
      await waitsToBeNamed(ctx, main.id, person, agentId, family);
    }
  }
}
