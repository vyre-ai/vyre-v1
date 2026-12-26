// Where a talk starts in a person's main chat with their Assistant (#adk4agpw). Words said from Home begin something new: a line goes in above them, the older talk stays readable, and the agent starts clean
// below the line. The line is an ordinary system message; the engine asks `chat.talk` for the messages a talk goes from and to, and never reads the line itself.
import { isHostOwnService } from "../../../lib/trust.ts";
import { ensure, insertMessage, lastMessages, messageBy, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

/** Written by the server only: a person's own words are never of kind "system", whatever they say. */
const LINE = "Fresh context";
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

/** Puts the line under what was said, when there is something to leave behind. Call inside together(), after atWork() said no. */
export function startFresh(ctx: ChatCtx, threadId: string, person: string): void {
  const said = lastMessages(ctx.db, threadId, 50)
    .reverse()
    .find((m) => (m.kind !== "system" && m.kind !== "quiet") || (m.kind === "system" && m.body === LINE));
  // an empty chat, or a line that is still waiting for its first words
  if (!said || said.kind === "system") return;
  if (said.author === person && ctx.now() - said.createdAt < SAME_BREATH_MS) return;
  insertMessage(ctx, threadId, { author: person, kind: "system", body: LINE });
}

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
  const lines = ctx.db.all(
    `SELECT l.threadSeq AS seq, (SELECT MIN(m.threadSeq) FROM chat_message m WHERE m.thread = l.thread AND m.threadSeq > l.threadSeq AND m.kind = 'text' AND m.author LIKE 'usr_%') AS opens
     FROM chat_message l WHERE l.thread = ? AND l.kind = 'system' AND l.body = ? AND l.author LIKE 'usr_%' ORDER BY l.threadSeq`,
    input.threadId,
    LINE,
  ) as Array<{ seq: number; opens: number | null }>;
  const starts = lines.flatMap((l) => (l.opens === null ? [] : [Number(l.opens)]));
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
