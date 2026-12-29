// Erase a chat thread or a channel for good, and remove old messages past retention (governance; P-CC_39). A thread goes whole: its messages and blocks (the words), plans, agents, members, sequence counter
// and the field clocks of each, and the inline threads under it. A channel goes with its main thread and every thread that names it. A private chat's per-turn audit rows go too when that table exists.
// DECISION: attachments in a message are Files files the people own; they are not deleted here (governance finds files on its own). The search index follows the events.
// DECISION: the age purge deletes canonical transcript rows and messages (with their blocks) older than the cutoff, in threads not listed in skipThreadIds (governance passes held threads), oldest first. The thread row and its title stay.
import { leaving } from "../../../host/src/seams/answer-kept.ts";
import { heldAmong, refuseHeld } from "../../../packages/contracts/src/legal-hold.ts";
import { ensure } from "../projections.ts";
import { deletedBefore, forgetDeleted } from "./archive-state.ts";
import { threadHoldItem } from "./holds.ts";
import { ownedIn, trashOwned } from "./owned.ts";
import { forgetMentions } from "./pace.ts";
import type { ChatCtx } from "../projections.ts";

type Row = Record<string, unknown>;
const DEFAULT_LIMIT = 500;

/** A statement on a table a later packet adds (the private chat audit): a missing table is not an error. */
function ifTable<T>(run: () => T, otherwise: T): T {
  try {
    return run();
  } catch (e) {
    if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    return otherwise;
  }
}

/** The thread, and the inline threads under it, deepest first. */
export function family(ctx: ChatCtx, root: string): string[] {
  const out: string[] = [];
  const walk = (id: string): void => {
    for (const c of ctx.db.all(`SELECT id FROM chat_thread WHERE "parentThreadId" = ?`, id) as Row[])
      walk(String(c["id"]));
    out.push(id);
  };
  walk(root);
  return out;
}

function dropThread(ctx: ChatCtx, id: string): void {
  forgetMentions(ctx, { thread: id });
  for (const m of ctx.db.all(`SELECT id FROM chat_message WHERE thread = ?`, id) as Row[])
    ctx.db.run(`DELETE FROM chat_message__fm WHERE id = ?`, String(m["id"]));
  ctx.db.run(`DELETE FROM chat_message_past WHERE message IN (SELECT id FROM chat_message WHERE thread = ?)`, id);
  ctx.db.run(`DELETE FROM chat_home_order WHERE message IN (SELECT id FROM chat_message WHERE thread = ?)`, id);
  ctx.db.run(`DELETE FROM chat_message WHERE thread = ?`, id);
  ctx.db.run(`DELETE FROM chat_block WHERE thread = ?`, id);
  ctx.db.run(`DELETE FROM chat_plan WHERE thread = ?`, id);
  for (const t of ["chat_thread_agent", "chat_thread_member"] as const) {
    for (const r of ctx.db.all(`SELECT id FROM ${t} WHERE thread = ?`, id) as Row[])
      ctx.db.run(`DELETE FROM ${t}__fm WHERE id = ?`, String(r["id"]));
    ctx.db.run(`DELETE FROM ${t} WHERE thread = ?`, id);
  }
  ctx.db.run(`DELETE FROM chat_thread_seq WHERE thread = ?`, id);
  // tables other packets create when first used: the canonical transcript and its summary (the words of the turns), read markers, and the private chat key record and its per-turn audit rows
  for (const t of [
    "chat_transcript_row",
    "chat_transcript_summary",
    "chat_thread_read",
    "chat_private_turn",
    "chat_private",
    "chat_screen",
    "chat_agent_main",
    "chat_former_name",
  ])
    ifTable(() => ctx.db.run(`DELETE FROM ${t} WHERE thread = ?`, id), { changes: 0 });
  ctx.db.run(`DELETE FROM chat_thread__fm WHERE id = ?`, id);
  ctx.db.run(`DELETE FROM chat_thread WHERE id = ?`, id);
}

const codeOf = (e: unknown): string => (e as { error?: { code?: string } } | null)?.error?.code ?? "";
/** Nothing left to remove: not found, or the pipeline hiding a resource that does not exist. */
const goneCode = (e: unknown): boolean => codeOf(e) === "validation.not_found" || codeOf(e) === "permission.not_found";

/**
 * The transcript of a chat is read as chats/<id>/transcript.md. Today that is a view of the transcript rows, but if a file stands at that path in Files (an export, a sync, a later packet that writes one) it is the
 * chat's words and goes with the chat: deleting it for good removes its versions too. A path with no file is nothing to do.
 */
async function dropTranscriptFile(ctx: ChatCtx, threadId: string): Promise<void> {
  let fileId: string | undefined;
  try {
    const r = (await ctx.call("files.resolve", { path: `chats/${threadId}/transcript.md` })) as {
      kind?: string;
      fileId?: string;
    };
    if (r.kind === "file" && r.fileId) fileId = r.fileId;
  } catch (e) {
    if (!goneCode(e)) throw e;
  }
  if (!fileId) return;
  try {
    await ctx.call("files.delete", { fileId });
  } catch (e) {
    if (!goneCode(e)) throw e;
  }
  try {
    await ctx.call("files.purge", { fileId });
  } catch (e) {
    if (!goneCode(e)) throw e;
  }
}

export async function threadErase(ctx: ChatCtx, input: { threadId: string; idempotencyKey: string }) {
  ensure(ctx.db);
  await refuseHeld(ctx, family(ctx, input.threadId).map((id) => threadHoldItem(ctx, id)), "chat");
  return dropFamily(ctx, input);
}

/** The erase itself, without asking about holds: for a thread chat made a moment ago and takes back (continue-seated.ts), and for callers that asked already. */
export async function dropFamily(ctx: ChatCtx, input: { threadId: string }) {
  if ((ctx.db.all(`SELECT id FROM chat_thread WHERE id = ?`, input.threadId) as Row[]).length === 0)
    return { erased: false };
  const ids = family(ctx, input.threadId);
  const made = ownedIn(ctx, ids); // agents the chat made for itself: gone with it
  for (const id of ids) await dropTranscriptFile(ctx, id);
  leaving(ids); // all of them first: a thread is open by the chat it is under
  for (const id of ids) dropThread(ctx, id);
  await trashOwned(ctx, made);
  ctx.emit("thread.erased", `entity/${input.threadId}`, { threadId: input.threadId });
  // the threads of its family went too (threads under it, helpers): those who keep data by thread hear of each
  for (const id of ids) if (id !== input.threadId) ctx.emit("thread.erased", `entity/${id}`, { threadId: id });
  return { erased: true };
}

/** Every thread of a channel, with the threads under each. */
export function channelThreads(ctx: ChatCtx, channelId: string): string[] {
  const main = ctx.db.all(`SELECT "mainThread" AS id FROM chat_channel WHERE id = ?`, channelId) as Row[];
  const direct = ctx.db.all(`SELECT id FROM chat_thread WHERE "channelId" = ?`, channelId) as Row[];
  const roots = new Set([...main, ...direct].filter((t) => t["id"]).map((t) => String(t["id"])));
  return [...new Set([...roots].flatMap((r) => family(ctx, r)))];
}

export async function channelErase(ctx: ChatCtx, input: { channelId: string; idempotencyKey: string }) {
  ensure(ctx.db);
  const ch = (ctx.db.all(`SELECT * FROM chat_channel WHERE id = ?`, input.channelId) as Row[])[0];
  if (!ch) return { erased: false };
  const seen = new Set(channelThreads(ctx, input.channelId));
  await refuseHeld(ctx, [{ id: input.channelId }, ...[...seen].map((id) => threadHoldItem(ctx, id))], "channel");
  const made = ownedIn(ctx, [...seen]); // agents the channel made for itself: gone with it
  for (const id of seen) await dropTranscriptFile(ctx, id);
  leaving([input.channelId, ...seen]); // all of them first: a thread is open by its channel, and a channel by its main thread
  for (const id of seen) dropThread(ctx, id);
  await trashOwned(ctx, made);
  // a project that loses its chat gets a new one, as open as this was
  if (ch["visibility"] === "public") ctx.db.run(`INSERT OR IGNORE INTO chat_was_open (channelId) VALUES (?)`, input.channelId);
  ctx.db.run(`DELETE FROM chat_channel WHERE id = ?`, input.channelId);
  ctx.emit("channel.erased", `entity/${input.channelId}`, { channelId: input.channelId });
  // and each of its threads, so the modules that keep data by thread drop it too
  for (const id of seen) ctx.emit("thread.erased", `entity/${id}`, { threadId: id });
  return { erased: true };
}

/** Could everybody in the company read this channel when it was erased? Told only to the jobs that make a project's new chat (MODULE_PATH_CALL). */
export function wasOpen(ctx: ChatCtx, input: { channelId: string }): { open: boolean } {
  ensure(ctx.db);
  return { open: ctx.db.all(`SELECT 1 FROM chat_was_open WHERE channelId = ?`, input.channelId).length > 0 };
}

export async function transcriptPurge(
  ctx: ChatCtx,
  input: { before: number; limit?: number; skipThreadIds?: string[]; idempotencyKey: string },
) {
  ensure(ctx.db);
  const limit = input.limit ?? DEFAULT_LIMIT;
  const skip = new Set(input.skipThreadIds ?? []);
  // what is on legal hold stays, whoever asks: its words, and the whole chat when a thread under it is held
  const all = (ctx.db.all(`SELECT id FROM chat_thread`) as Row[]).map((t) => threadHoldItem(ctx, String(t["id"])));
  const { held } = await heldAmong(ctx, all);
  for (const id of held) skip.add(id);
  const keepChats = new Set(skip);
  for (const t of all) if (family(ctx, t.id).some((id) => held.has(id))) keepChats.add(t.id);
  // chats a person deleted (hidden, kept for Undo and the audit trail) go for good once they are older than the cutoff: the one retention purge, no second path
  let erasedChats = 0;
  for (const id of deletedBefore(ctx, input.before, keepChats, limit)) {
    const ids = family(ctx, id);
    for (const t of ids) await dropTranscriptFile(ctx, t);
    leaving(ids);
    for (const t of ids) dropThread(ctx, t);
    forgetDeleted(ctx, id);
    // every thread of the family went, so the modules that keep data by thread drop it for each
    for (const t of ids) ctx.emit("thread.erased", `entity/${t}`, { threadId: t });
    erasedChats++;
  }
  // the canonical transcript rows first (they hold the turns' words, oldest first), then the messages; both count against the one batch limit
  const turns = ifTable(() => ctx.db.all(`SELECT thread, idx, at FROM chat_transcript_row`) as Row[], [])
    .filter((r) => Number(r["at"]) < input.before && !skip.has(String(r["thread"])))
    .sort(
      (a, b) =>
        Number(a["at"]) - Number(b["at"]) ||
        String(a["thread"]).localeCompare(String(b["thread"])) ||
        Number(a["idx"]) - Number(b["idx"]),
    );
  const turnBatch = turns.slice(0, limit);
  for (const r of turnBatch)
    ctx.db.run(`DELETE FROM chat_transcript_row WHERE thread = ? AND idx = ?`, String(r["thread"]), Number(r["idx"]));
  const room = Math.max(0, limit - turnBatch.length - erasedChats);
  const due = (ctx.db.all(`SELECT id, thread, "createdAt" FROM chat_message`) as Row[])
    .filter((m) => Number(m["createdAt"]) < input.before && !skip.has(String(m["thread"])))
    .sort((a, b) => Number(a["createdAt"]) - Number(b["createdAt"]) || String(a["id"]).localeCompare(String(b["id"])));
  const batch = due.slice(0, room);
  for (const m of batch) {
    const id = String(m["id"]);
    forgetMentions(ctx, { message: id });
    ctx.db.run(`DELETE FROM chat_block WHERE message = ?`, id);
    ctx.db.run(`DELETE FROM chat_message__fm WHERE id = ?`, id);
    ctx.db.run(`DELETE FROM chat_message_past WHERE message = ?`, id);
    ctx.db.run(`DELETE FROM chat_home_order WHERE message = ?`, id);
    ctx.db.run(`DELETE FROM chat_message WHERE id = ?`, id);
  }
  const removed = batch.length + turnBatch.length + erasedChats;
  // the ids of the messages removed, so what hangs under a message (the engine's subagent rows) goes in the same pass
  ctx.emit("transcripts.purged", `entity/${removed}`, { removed, messageIds: batch.map((m) => String(m["id"])) });
  return { removed, more: turns.length > turnBatch.length || due.length > batch.length || erasedChats >= limit };
}
