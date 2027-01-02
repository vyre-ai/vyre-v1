// @reads /modules/chat/migrations/0013_agent_main.sql
// A person's one main chat with an agent (2.0, DESIGN-AGENTS-2.0 parts 3 and 13). Every door that opens "your chat with this agent" asks here, so they all open the same one.
//   mainWith     finds it, or makes it: the remembered one while it is still only theirs, else the chat of theirs with the latest talk, else a new one
//   threadsMain  threads.main, the same for the person who asks
//   renameMains  a renamed agent: each of its main chats takes the new name
//   nameMains    main chats named for a topic by an earlier version take the agent's name
// A main chat is titled with the agent's name and nothing else: no topic (title.ts) and no typed name (threads.update) replaces it. A name it had before is kept (former-name.ts).
// Nothing is moved or joined together: their other chats with the agent stay as they are, beside it.
import { addAgent, addMember, agentsOf, askerOf, ensure, insertThread, membersOf, raise, refuseUnseenAgents, threadBy, threadOut, together } from "../projections.ts";
import type { ChatCtx, Db, ThreadRec } from "../projections.ts";
import { archivedIds } from "./archive-state.ts";
import { keepName } from "./former-name.ts";
import { touch } from "./load.ts";
import { ensurePrivate, sealedBy } from "./private-store.ts";
import { MAX_TITLE, ensureTitleState } from "./title-state.ts";
import { callCode } from "./call-code.ts";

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

/** Whether nobody but this person and this agent was ever in it: somebody who has left counts, and so does another agent, because their words are still in it. */
export const NEVER_OTHERS = `NOT EXISTS (SELECT 1 FROM chat_thread_member m WHERE m.thread = t.id AND m.principal NOT IN (?, ?))
  AND NOT EXISTS (SELECT 1 FROM chat_thread_agent o WHERE o.thread = t.id AND o.agentId != ?)`;

function remembered(db: Db, person: string, agentId: string): ThreadRec | null {
  const row = db.all('SELECT "thread" FROM chat_agent_main WHERE "person" = ? AND "agentId" = ?', person, agentId)[0] as { thread: string } | undefined;
  const t = row ? threadBy(db, row.thread) : null;
  return t && onlyTheirs(db, t, person, agentId) ? t : null;
}

/** The chat mainWith would give, without making one: for a screen that only looks. */
export function mainNow(ctx: ChatCtx, person: string, agentId: string): ThreadRec | null {
  ensure(ctx.db);
  ensurePrivate(ctx.db);
  return remembered(ctx.db, person, agentId) ?? latest(ctx, person, agentId);
}

/** Whether this chat is somebody's main chat with an agent. That one is always there: closed, it opens again when they write in it. */
export function isMainChat(db: Db, t: ThreadRec): boolean {
  ensurePrivate(db);
  const rows = db.all('SELECT "person", "agentId" FROM chat_agent_main WHERE "thread" = ?', t.id) as Array<{ person: string; agentId: string }>;
  return rows.some((r) => onlyTheirs(db, t, r.person, r.agentId));
}

/** The chat they already have, the one talked in last first. One they closed or put away is not brought back, and one about a folder stays about that folder. */
function latest(ctx: ChatCtx, person: string, agentId: string): ThreadRec | null {
  const away = archivedIds(ctx, person);
  const rows = ctx.db.all(
    `SELECT t."id" AS "id" FROM chat_thread t
       JOIN chat_thread_agent a ON a."thread" = t."id" AND a."agentId" = ? AND a."deleted_at" IS NULL
       JOIN chat_thread_member p ON p."thread" = t."id" AND p."principal" = ? AND p."deleted_at" IS NULL
     WHERE t."kind" = 'chat' AND t."deleted_at" IS NULL AND t."closedAt" IS NULL AND t."folderId" IS NULL AND ${NEVER_OTHERS}
     ORDER BY COALESCE((SELECT MAX(m."createdAt") FROM chat_message m WHERE m."thread" = t."id" AND m."kind" != 'system' AND m."deleted_at" IS NULL), 0) DESC, t."createdAt" DESC, t."id" DESC`,
    agentId,
    person,
    person,
    agentId,
    agentId,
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
  // nobody chose this name: if this stops being the main chat, chat.title_make may name it for its topic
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
  if (had) return together(ctx, () => named(ctx, had, person, agentName));
  return together(ctx, () => {
    const t = named(ctx, latest(ctx, person, agentId) ?? make(ctx, person, agentId, agentName), person, agentName);
    ctx.db.run(
      'INSERT INTO chat_agent_main ("person", "agentId", "thread") VALUES (?, ?, ?) ON CONFLICT ("person", "agentId") DO UPDATE SET "thread" = excluded."thread"',
      person,
      agentId,
      t.id,
    );
    return t;
  });
}

/** Gives a main chat its agent's name, when it is known and the chat says something else. What it said before is kept. */
function named(ctx: ChatCtx, t: ThreadRec, person: string, agentName: string | undefined, renamed = false): ThreadRec {
  const title = asTitle(agentName ?? "");
  if (title === "") return t;
  // whether the name it has now is one Vyre gave it for the agent: a renamed agent's old name is nobody's to keep
  ensureTitleState(ctx.db);
  const ours = (ctx.db.all('SELECT "source" FROM "chat_title_state" WHERE "thread" = ?', t.id)[0] as { source: string } | undefined)?.source === "talk";
  if (!ours) ctx.db.run('INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, ?, 0, 0, ?) ON CONFLICT("thread") DO UPDATE SET "source" = excluded."source", "at" = excluded."at"', t.id, "talk", ctx.now());
  if (t.title === title) return t;
  if (t.title !== undefined && t.title !== "" && !(renamed && ours)) keepName(ctx.db, t.id, person, t.title, ctx.now());
  touch(ctx, t.id, "title = ?", title);
  ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["title"] });
  return threadBy(ctx.db, t.id)!;
}

type Main = { thread: string; person: string; agentId: string };

function mains(ctx: ChatCtx): Main[] {
  ensure(ctx.db);
  ensurePrivate(ctx.db);
  return ctx.db.all('SELECT "thread", "person", "agentId" FROM chat_agent_main') as Main[];
}

/** Names each of these that is still that person's main chat, and says which changed. */
function nameEach(ctx: ChatCtx, rows: Main[], name: string, renamed = false): string[] {
  const done: string[] = [];
  for (const { thread, person, agentId } of rows) {
    const t = threadBy(ctx.db, thread);
    if (!t || !onlyTheirs(ctx.db, t, person, agentId) || t.title === asTitle(name)) continue;
    together(ctx, () => named(ctx, t, person, name, renamed));
    done.push(t.id);
  }
  return done;
}

export function renameMains(ctx: ChatCtx, event: { payload: { agentId?: string; name?: string; was?: string } }): string[] {
  const { agentId, name } = event.payload;
  return agentId && name ? nameEach(ctx, mains(ctx).filter((r) => r.agentId === agentId), name, true) : [];
}

/** An agent whose name can not be read keeps its chats as they are: a later run names them. */
export async function nameMains(ctx: ChatCtx): Promise<void> {
  const rows = mains(ctx);
  for (const agentId of new Set(rows.map((r) => r.agentId))) {
    let name: unknown;
    try {
      name = ((await ctx.call?.("access.principals.get", { principal: { kind: "agent", id: agentId } })) as { principal?: { name?: unknown } } | undefined)?.principal?.name;
    } catch (e) {
      ctx.log.warn("an agent's name could not be read, so its chats keep their names for now", { agentId, code: callCode(e) });
    }
    if (typeof name === "string" && name.trim() !== "") nameEach(ctx, rows.filter((r) => r.agentId === agentId), name);
  }
}

export async function threadsMain(ctx: ChatCtx, input: { agentId: string }) {
  const person = askerOf(ctx);
  if (ctx.principal.kind !== "person" || !person.startsWith("usr_"))
    raise(ctx, "validation.precondition_failed", "Only a person opens their own chat with an agent.");
  await refuseUnseenAgents(ctx, [input.agentId]);
  const got = (await ctx.call?.("agents.get", { agentId: input.agentId })) as { agent?: { name?: string } } | null | undefined;
  return { thread: threadOut(ctx.db, mainWith(ctx, person, input.agentId, got?.agent?.name)) };
}
