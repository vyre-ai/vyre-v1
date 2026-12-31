// A person deletes a message of theirs: what memory learned from it goes too (state source_removed, in Trash), whatever way it was learned and whatever the nightly tidying made of it since.
// Told twice, on purpose: the chat module asks at once (memory.source_removed), and the consumer of message.deleted does the same again from the log, so a stop between the two loses nothing.
// A learning pass that read the message before it was deleted, and answers after, finds it here as taken back (takenBack) and keeps nothing from it.
import { actorOf, ensure, loadFact, makeAccess, orNull, raise, readFact, rowsOf, str } from "../projections.ts";
import type { Fact, MemCtx } from "../projections.ts";
import { whoIs } from "../trail.ts";
import type { Who } from "../trail.ts";
import { trashFact, untrash } from "./lifecycle.ts";
import { endRequests } from "./requests.ts";

/** No learning pass runs for a week: a mark older than that has done its work. */
const KEEP_MARK_MS = 7 * 86_400_000;

const ready = new WeakSet<object>();
function marks(db: MemCtx["db"]): void {
  if (ready.has(db)) return;
  db.run(
    "CREATE TABLE IF NOT EXISTS memory_taken_back (message_id TEXT NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (message_id, person))",
  );
  ready.add(db);
}

/** Did this person delete this message? Ask right before a write, with no wait in between. Only their own word counts: nobody can keep memory from learning what somebody else said. */
export function takenBack(ctx: Pick<MemCtx, "db">, messageId: string, person: string): boolean {
  marks(ctx.db);
  return rowsOf(ctx.db, "SELECT 1 AS x FROM memory_taken_back WHERE message_id = ? AND person = ?", messageId, person).length > 0;
}

/**
 * The messages of `person` that the calling agent is answering now: what it saves in this turn is learned from them. Nothing the agent sends counts: the engine names them, and the host names the one that
 * started the turn, also when the engine has let a deleted message go. None for a routine, a wake or somebody else's message. A call that fails is not caught: a fact is not kept without its message.
 */
export async function answeredNow(ctx: MemCtx, person: string): Promise<string[]> {
  if (ctx.principal.kind !== "agent") return [];
  const r = (await ctx.call("engine.turn.asked_by", {})) as { askedBy?: { person: string; messageIds: string[] } } | null;
  const ids = r?.askedBy?.person === person ? r.askedBy.messageIds : [];
  const first = ctx.turn?.authorKind === "person" && ctx.turn.authorId === person ? ctx.turn.messageId : undefined;
  return [...new Set(first === undefined ? ids : [first, ...ids])];
}

/** Right before the write, with no wait in between: one of these messages is deleted, so nothing is kept from this turn. */
export function refuseTakenBack(ctx: MemCtx, messageIds: readonly string[], person: string): void {
  if (messageIds.some((id) => takenBack(ctx, id, person)))
    raise(ctx, "validation.precondition_failed", "The message this came from was deleted, so nothing from it is kept.");
}

/** Every fact learned from the message, in Trash or not. Facts from before the message was kept on the row are found by their link to it, or by the key of the capture that wrote them. */
function learnedFrom(ctx: MemCtx, messageId: string): Fact[] {
  const key = `${messageId}:`;
  return rowsOf(
    ctx.db,
    "SELECT * FROM memory_facts WHERE msg_id = ? OR id IN (SELECT fact_id FROM memory_fact_links WHERE (kind = 'message' AND ref = ?) " +
      "OR (kind = 'capture' AND substr(ref, instr(ref, ':') + 1, ?) = ?))",
    messageId,
    messageId,
    key.length,
    key,
  ).map((r) => readFact(ctx, r));
}

/** What the nightly tidying itself wrote from this fact: its words put another way, joined with another's, or a pattern seen in several. */
function tidiedFrom(ctx: MemCtx, f: Fact): Fact[] {
  return rowsOf(
    ctx.db,
    "SELECT * FROM memory_facts WHERE proposed_by = 'upkeep' AND (replaces = ? OR id = ? OR id IN (SELECT fact_id FROM memory_fact_links WHERE kind = 'derived_from' AND ref = ?))",
    f.id,
    f.mergedInto ?? "",
    f.id,
  ).map((r) => readFact(ctx, r));
}

/** What stood before this fact holds again: what was joined into it, and the statement it replaced (past those that go with it). */
function holdsAgain(ctx: MemCtx, gone: Fact, who: Who, source: string): void {
  let at: Fact | null = gone;
  while (at) {
    for (const r of rowsOf(ctx.db, "SELECT * FROM memory_facts WHERE merged_into = ? AND trashed_at IS NOT NULL", at.id)) {
      const joined = readFact(ctx, r);
      if (joined.state !== "source_removed") untrash(ctx, joined, "trash", who, source);
    }
    const before: Fact | null = at.replaces ? loadFact(ctx, at.replaces) : null;
    if (before?.state === "source_removed") {
      at = before;
      continue;
    }
    if (before?.status === "closed")
      ctx.db.run("UPDATE memory_facts SET status = 'current', valid_to = NULL, closed_at = NULL WHERE id = ?", before.id);
    return;
  }
}

/** An open question that named the fact is moot, and the other side of a dispute is no longer disputed. */
function settleQuestions(ctx: MemCtx, f: Fact, by: string): void {
  for (const q of rowsOf(ctx.db, "SELECT * FROM memory_questions WHERE status = 'open' AND (fact_a = ? OR fact_b = ?)", f.id, f.id)) {
    const other = str(q["fact_a"]) === f.id ? orNull(q["fact_b"]) : str(q["fact_a"]);
    ctx.db.run(
      "UPDATE memory_questions SET status = 'resolved', resolved_at = ?, resolved_by = ?, resolution = 'drop' WHERE id = ?",
      ctx.now(),
      by,
      str(q["id"]),
    );
    if (other) ctx.db.run("UPDATE memory_facts SET state = NULL WHERE id = ? AND state = 'disputed'", other);
  }
}

async function drop(ctx: MemCtx, messageId: string, who: Who, may: (f: Fact) => boolean | Promise<boolean>): Promise<number> {
  ensure(ctx.db);
  marks(ctx.db);
  const now = ctx.now();
  ctx.db.run("DELETE FROM memory_taken_back WHERE at < ?", now - KEEP_MARK_MS);
  ctx.db.run("INSERT OR IGNORE INTO memory_taken_back (message_id, person, at) VALUES (?, ?, ?)", messageId, who.actor, now);
  const ids = new Set<string>();
  for (const f of learnedFrom(ctx, messageId)) if (await may(f)) ids.add(f.id);
  // from here to the end of the last loop nothing waits. A Set also walks what is added on the way: a rewrite of a rewrite goes as well
  for (const id of ids) {
    const f = loadFact(ctx, id);
    if (f) for (const t of tidiedFrom(ctx, f)) ids.add(t.id);
  }
  for (const id of ids) ctx.db.run("UPDATE memory_facts SET state = 'source_removed' WHERE id = ?", id);
  const source = `message:${messageId}`;
  const dropped: string[] = [];
  for (const id of ids) {
    const f = loadFact(ctx, id);
    if (!f || f.trashedAt !== null || f.status === "removed") continue;
    // only a fact that still held gives its place back: what somebody has said since stays the newest word. Trash comes last, so a stop halfway is done over by the next telling
    if (f.status === "current") holdsAgain(ctx, f, who, source);
    settleQuestions(ctx, f, who.actor);
    trashFact(ctx, f, { reason: "source removed", action: "delete", source, who });
    dropped.push(id);
  }
  if (dropped.length > 0)
    ctx.emit("memory.removed", who.actor, { factIds: dropped, by: who.actor });
  await endRequests(ctx, ids, "Its message was deleted");
  return dropped.length;
}

/**
 * A message was deleted. Only the chat module's own delete may say so: anybody else could name a message that still stands. Within that, only what came from the person who deletes, or what they may edit.
 */
export async function sourceRemoved(ctx: MemCtx, input: { threadId: string; messageId: string }): Promise<{ dropped: number }> {
  if ((ctx.depth ?? 0) < 1 || ctx.callerCap !== "chat.delete_message" || ctx.callerModule !== "chat")
    raise(ctx, "permission.no_grant", "Memory forgets a message when the message is deleted. To forget one thing, remove that fact.");
  ensure(ctx.db);
  const me = actorOf(ctx);
  const access = makeAccess(ctx, { write: true });
  const may = async (f: Fact): Promise<boolean> =>
    f.sourcePerson === me ||
    access.isAdmin() ||
    (f.layer !== "person" && (await access.can(f.layer, f.ownerRef, f.agentId, f.projectId, "edit")));
  return { dropped: await drop(ctx, input.messageId, { ...whoIs(ctx), actor: me }, may) };
}

/** The same from the log (message.deleted), run by the host: only for a person, and only what came from the one who deleted it. */
export async function followDeletedMessage(ctx: MemCtx, e: { actor?: string; payload: Record<string, unknown> }): Promise<void> {
  const person = e.actor;
  const messageId = e.payload["messageId"];
  if (!person?.startsWith("usr_") || typeof messageId !== "string") return;
  await drop(ctx, messageId, { actor: person, kind: "person" }, (f) => f.sourcePerson === person);
}
