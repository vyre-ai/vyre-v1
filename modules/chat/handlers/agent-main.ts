// @reads /modules/chat/migrations/0013_agent_main.sql
// A person's one main chat with an agent (2.0, DESIGN-AGENTS-2.0 parts 3 and 13). Every door that opens "your chat with this agent" asks here, so they all open the same one.
//   mainWith     finds it, or makes it: the remembered one while it is still only theirs, else the chat of theirs with the latest talk, else a new one
//   threadsMain  threads.main, the same for the person who asks
//   renameMains  a renamed agent: each main chat still carrying its old name takes the new one
// Nothing is moved or joined together: their other chats with the agent stay as they are, beside it.
import { addAgent, addMember, agentsOf, askerOf, ensure, insertThread, membersOf, raise, refuseUnseenAgents, threadBy, threadOut, together } from "../projections.ts";
import type { ChatCtx, Db, ThreadRec } from "../projections.ts";
import { archivedIds } from "./archive-state.ts";
import { touch } from "./load.ts";
import { ensurePrivate, sealedBy } from "./private.ts";
import { MAX_TITLE, ensureTitleState } from "./title-state.ts";

const asTitle = (name: string): string => name.trim().slice(0, MAX_TITLE);

/** Whether a chat is between this person and this agent alone and about nothing else. A sealed one does not count: it takes no plain text, and a line of Vyre's own would stand in it unsealed. */
export function onlyTheirs(db: Db, t: ThreadRec, person: string, agentId: string): boolean {
  if (t.kind !== "chat" || !t.listed) return false;
  if ([t.channelId, t.scopeType, t.recordId, t.projectId, t.parentThreadId, t.foldedInto].some((x) => x !== undefined)) return false;
  const people = membersOf(db, t.id);
  const agents = agentsOf(db, t.id);
  return (
    people.includes(person) &&
    people.every((p) => p === person || p === agentId) &&
    agents.length === 1 &&
    agents[0]!.agentId === agentId &&
    sealedBy(db, t.id) === null
  );
}

function remembered(db: Db, person: string, agentId: string): ThreadRec | null {
  const row = db.all('SELECT "thread" FROM chat_agent_main WHERE "person" = ? AND "agentId" = ?', person, agentId)[0] as { thread: string } | undefined;
  const t = row ? threadBy(db, row.thread) : null;
  return t && onlyTheirs(db, t, person, agentId) ? t : null;
}

/** Whether this chat is somebody's main chat with an agent. That one is always there: closed, it opens again when they write in it. */
export function isMainChat(db: Db, t: ThreadRec): boolean {
  ensurePrivate(db);
  const rows = db.all('SELECT "person", "agentId" FROM chat_agent_main WHERE "thread" = ?', t.id) as Array<{ person: string; agentId: string }>;
  return rows.some((r) => onlyTheirs(db, t, r.person, r.agentId));
}

/** The chat they already have, the one talked in last first. One they closed or put away is not brought back. */
function latest(ctx: ChatCtx, person: string, agentId: string): ThreadRec | null {
  const away = archivedIds(ctx, person);
  const rows = ctx.db.all(
    `SELECT t."id" AS "id" FROM chat_thread t
       JOIN chat_thread_agent a ON a."thread" = t."id" AND a."agentId" = ? AND a."deleted_at" IS NULL
       JOIN chat_thread_member p ON p."thread" = t."id" AND p."principal" = ? AND p."deleted_at" IS NULL
     WHERE t."kind" = 'chat' AND t."deleted_at" IS NULL AND t."closedAt" IS NULL
     ORDER BY COALESCE((SELECT MAX(m."createdAt") FROM chat_message m WHERE m."thread" = t."id" AND m."kind" != 'system' AND m."deleted_at" IS NULL), 0) DESC, t."createdAt" DESC, t."id" DESC`,
    agentId,
    person,
  ) as Array<{ id: string }>;
  for (const { id } of rows) {
    const t = away.has(id) ? null : threadBy(ctx.db, id);
    if (t && onlyTheirs(ctx.db, t, person, agentId)) return t;
  }
  return null;
}

function make(ctx: ChatCtx, person: string, agentId: string, agentName: string | undefined): ThreadRec {
  const t = insertThread(ctx, { kind: "chat", title: asTitle(agentName ?? "") || undefined, starter: person, listed: true });
  addMember(ctx, t.id, person, "owner");
  addAgent(ctx, t.id, { agentId, mode: "lead", addedBy: person });
  // the agent's name stands in until there is a topic: nobody chose it, so chat.title_make may still name the chat
  ensureTitleState(ctx.db);
  ctx.db.run('INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, ?, 0, 0, ?)', t.id, "talk", ctx.now());
  ctx.emit("thread.started", t.id, { threadId: t.id, kind: t.kind, starter: person });
  ctx.emit("agent.engaged", t.id, { threadId: t.id, agentId, mode: "lead", by: person });
  return t;
}

/** The chat that opening this agent would land in, when there is one. It only reads. */
export function theirMain(ctx: ChatCtx, person: string, agentId: string): string | null {
  ensurePrivate(ctx.db);
  return (remembered(ctx.db, person, agentId) ?? latest(ctx, person, agentId))?.id ?? null;
}

/** Whoever calls has settled that this person may talk to this agent. It never waits in between, so two doors at once cannot make two. */
export function mainWith(ctx: ChatCtx, person: string, agentId: string, agentName?: string): ThreadRec {
  ensure(ctx.db);
  ensurePrivate(ctx.db);
  const had = remembered(ctx.db, person, agentId);
  if (had) return had;
  return together(ctx, () => {
    const t = latest(ctx, person, agentId) ?? make(ctx, person, agentId, agentName);
    ctx.db.run(
      'INSERT INTO chat_agent_main ("person", "agentId", "thread") VALUES (?, ?, ?) ON CONFLICT ("person", "agentId") DO UPDATE SET "thread" = excluded."thread"',
      person,
      agentId,
      t.id,
    );
    return t;
  });
}

/** A main chat is titled with the agent name until it has a topic, so a rename reaches it. A topic, and a title somebody typed for the talk of now, stay. */
export function renameMains(ctx: ChatCtx, event: { payload: { agentId?: string; name?: string; was?: string } }): string[] {
  const { agentId, name, was } = event.payload;
  if (!agentId || !name || !was) return [];
  ensure(ctx.db);
  ensurePrivate(ctx.db);
  ensureTitleState(ctx.db);
  const rows = ctx.db.all(
    `SELECT DISTINCT m."thread" AS "thread" FROM chat_agent_main m
     WHERE m."agentId" = ? AND NOT EXISTS (SELECT 1 FROM chat_title_state s WHERE s."thread" = m."thread" AND s."source" = 'user')`,
    agentId,
  ) as Array<{ thread: string }>;
  const done: string[] = [];
  for (const { thread } of rows) {
    const t = threadBy(ctx.db, thread);
    if (!t || t.title !== asTitle(was)) continue;
    touch(ctx, t.id, "title = ?", asTitle(name));
    ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["title"] });
    done.push(t.id);
  }
  return done;
}

export async function threadsMain(ctx: ChatCtx, input: { agentId: string }) {
  const person = askerOf(ctx);
  if (ctx.principal.kind !== "person" || !person.startsWith("usr_"))
    raise(ctx, "validation.precondition_failed", "Only a person opens their own chat with an agent.");
  await refuseUnseenAgents(ctx, [input.agentId]);
  const got = (await ctx.call?.("agents.get", { agentId: input.agentId })) as { agent?: { name?: string } } | null | undefined;
  return { thread: threadOut(ctx.db, mainWith(ctx, person, input.agentId, got?.agent?.name)) };
}
