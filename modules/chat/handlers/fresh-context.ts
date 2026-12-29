// Where a talk starts in a person's main chat with their Assistant (#adk4agpw). Words said from Home begin something new: a line goes in above them, the older talk stays readable, and the agent starts clean
// below the line. The line is an ordinary system message; the engine asks `chat.talk` for the messages a talk goes from and to, and never reads the line itself.
import { firstRequest, titleFromRequest } from "../../../lib/chat-name.ts";
import { isHostOwnService } from "../../../lib/trust.ts";
import { ensure, insertMessage, lastMessages, messageBy, raise, threadBy } from "../projections.ts";
import { dropName } from "./title-state.ts";
import { dropKeptName, takeNameForLine } from "./former-name.ts";
import type { ChatCtx } from "../projections.ts";

/** Written by the server only: a person's own words are never of kind "system", whatever they say. */
export const LINE = "Fresh context";
/** A line that also keeps the name the chat had above it, so the older talk can still be found by it. */
export const NAMED = `${LINE}. Above: `;
export const isLine = (body: string): boolean => body === LINE || body.startsWith(NAMED);
const BY_PERSON = `kind = 'text' AND author LIKE 'usr_%'`;
/** Words this soon after words nobody answered yet are one thought in two messages. */
const SAME_BREATH_MS = 60_000;

/** Whether the agent works on the talk now, or is about to. When that cannot be read the words stay in the talk: a clean start in the middle of work would lose what the work is about. */
export async function atWork(ctx: ChatCtx, threadId: string): Promise<boolean> {
  try {
    const { turns } = (await ctx.call!("engine.turns.list", { threadId, state: ["queued", "running"], limit: 1 })) as {
      turns: unknown[];
    };
    return turns.length > 0;
  } catch (e) {
    ctx.log.warn("the turns of this chat could not be read, so the message stays in the talk above it", {
      error: e instanceof Error ? e.message : String(e),
    });
    return true;
  }
}

/** A name for the talk of now from its own first request, for a talk that has none: it was not made yet, or its words are gone. Null when it holds no request. */
function nameFromWords(ctx: ChatCtx, threadId: string): string | null {
  const said = ctx.db.all(`SELECT body FROM chat_message WHERE thread = ? AND threadSeq > ? AND ${BY_PERSON} AND deleted_at IS NULL ORDER BY threadSeq LIMIT 20`, threadId, lineAt(ctx, threadId)) as Array<{ body: string }>;
  const request = firstRequest(said.map((m) => ({ person: true, body: m.body })));
  return request === null ? null : titleFromRequest(request);
}

/** Whether a name repeats words of the talk of now that were deleted or edited since: those must not stay on the screen as a name. */
function fromGoneWords(ctx: ChatCtx, threadId: string, name: string): boolean {
  const line = lineAt(ctx, threadId);
  const gone = ctx.db.all(
    `SELECT body FROM chat_message WHERE thread = ? AND threadSeq > ? AND ${BY_PERSON} AND deleted_at IS NOT NULL
     UNION ALL SELECT p.body FROM chat_message_past p JOIN chat_message m ON m.id = p.message WHERE m.thread = ? AND m.threadSeq > ?`,
    threadId, line, threadId, line,
  ) as Array<{ body: string }>;
  return gone.some((m) => titleFromRequest(m.body) === name);
}

/** A message was deleted (`now` is null) or edited: when the line under its talk was named from its old words, the name goes or follows the new ones, at once in open chats too. */
export function followWords(ctx: ChatCtx, m: { id: string; thread: string; body: string }, now: string | null): void {
  const old = titleFromRequest(m.body);
  if (old === null) return;
  dropKeptName(ctx.db, m.thread, old);
  const line = ctx.db.all(
    "SELECT id, body FROM chat_message WHERE thread = ? AND threadSeq > (SELECT threadSeq FROM chat_message WHERE id = ?) AND kind = 'system' AND (body = ? OR substr(body, 1, ?) = ?) AND author LIKE 'usr_%' ORDER BY threadSeq LIMIT 1",
    m.thread, m.id, LINE, NAMED.length, NAMED,
  )[0] as { id: string; body: string } | undefined;
  if (line?.body !== `${NAMED}${old}`) return;
  const name = now === null ? null : titleFromRequest(now);
  if (name === old) return;
  ctx.db.run("UPDATE chat_message SET body = ?, version = version + 1, updated_at = ? WHERE id = ?", name === null ? LINE : `${NAMED}${name}`, ctx.now(), line.id);
  ctx.emit("message.edited", m.thread, { messageId: line.id, threadId: m.thread });
}

/** Puts the line under what was said, when there is something to leave behind. Call inside together(), after atWork() said no. */
export function startFresh(ctx: ChatCtx, threadId: string, person: string, agentName: string): void {
  const said = lastMessages(ctx.db, threadId, 50)
    .reverse()
    .find((m) => (m.kind !== "system" && m.kind !== "quiet") || (m.kind === "system" && isLine(m.body)));
  // an empty chat, or a line that is still waiting for its first words
  if (!said || said.kind === "system") return;
  if (said.author === person && ctx.now() - said.createdAt < SAME_BREATH_MS) return;
  const had = dropName(ctx, threadId, agentName);
  const before = had !== null && !fromGoneWords(ctx, threadId, had) ? had : (takeNameForLine(ctx.db, threadId, person) ?? nameFromWords(ctx, threadId));
  insertMessage(ctx, threadId, { author: person, kind: "system", body: before === null ? LINE : `${NAMED}${before}` });
}

/** Where the newest line stands in a chat, 0 when it has none. */
export function lineAt(ctx: ChatCtx, threadId: string): number {
  const rows = ctx.db.all("SELECT MAX(threadSeq) AS seq FROM chat_message WHERE thread = ? AND kind = 'system' AND (body = ? OR body LIKE ?) AND author LIKE 'usr_%'", threadId, LINE, `${NAMED}%`);
  return Number((rows[0] as { seq: number | null }).seq ?? 0);
}

/** The place of the first words of every talk that has a line above it, oldest first. */
function startsIn(ctx: ChatCtx, input: { threadId: string }): number[] {
  const lines = ctx.db.all(
    `SELECT l.threadSeq AS seq, (SELECT MIN(m.threadSeq) FROM chat_message m WHERE m.thread = l.thread AND m.threadSeq > l.threadSeq AND m.kind = 'text' AND m.author LIKE 'usr_%') AS opens
     FROM chat_message l WHERE l.thread = ? AND l.kind = 'system' AND (l.body = ? OR l.body LIKE ?) AND l.author LIKE 'usr_%' ORDER BY l.threadSeq`,
    input.threadId,
    LINE,
    `${NAMED}%`,
  ) as Array<{ seq: number; opens: number | null }>;
  return lines.flatMap((l) => (l.opens === null ? [] : [Number(l.opens)]));
}

/** Where the talk that holds this place in the chat begins; 0 when no line stands above it. */
export const talkFrom = (ctx: ChatCtx, threadId: string, at: number): number =>
  startsIn(ctx, { threadId }).filter((s) => s <= at).pop() ?? 0;

/**
 * The talk a message belongs to, or the talk of now: `first` is the first message of a person in it, `until` the first one of the next talk. Without a line above there is no `first`: the chat was never cut there.
 * A line counts only once a person said something under it, so a server stopped between the two cuts nothing. Deleted words still hold their talk's place.
 */
export function talk(ctx: ChatCtx, input: { threadId: string; messageId?: string }): { first?: string; until?: string } {
  ensure(ctx.db);
  if (!isHostOwnService(ctx.principal)) raise(ctx, "permission.no_grant", "Only Vyre asks this.");
  if (!threadBy(ctx.db, input.threadId)) raise(ctx, "validation.not_found", "That chat does not exist.");
  const one = (sql: string, ...args: unknown[]): Record<string, unknown> | undefined =>
    ctx.db.all(`SELECT id, threadSeq FROM chat_message WHERE thread = ? AND ${sql} LIMIT 1`, input.threadId, ...args)[0] as
      | Record<string, unknown>
      | undefined;
  const starts = startsIn(ctx, input);
  const m = input.messageId === undefined ? null : messageBy(ctx.db, input.messageId);
  const at = m && m.thread === input.threadId ? m.seq : Number.MAX_SAFE_INTEGER;
  const start = starts.filter((s) => s <= at).pop();
  const next = starts.find((s) => s > at);
  const opens = (from: number, to: number): string =>
    String(
      (one(`${BY_PERSON} AND deleted_at IS NULL AND threadSeq >= ? AND threadSeq < ? ORDER BY threadSeq`, from, to) ??
        one("threadSeq = ?", from))!["id"],
    );
  const end = next ?? Number.MAX_SAFE_INTEGER;
  return {
    ...(start === undefined ? {} : { first: opens(start, end) }),
    ...(next === undefined ? {} : { until: opens(next, starts.find((s) => s > next) ?? Number.MAX_SAFE_INTEGER) }),
  };
}
