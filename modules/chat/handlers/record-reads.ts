// The written record of a chat holds what an agent read there for one person, also in a group chat that others may open. An agent that looks it up later has read what those rows were made from.
import { notePlaces } from "../../../host/src/seams/answer-reads.ts";
import { behindLines, noteSources } from "../../../host/src/seams/made-from.ts";
import type { ChatCtx } from "../projections.ts";

/** The chats whose rows this answer holds: the one asked for, or those a search found. */
const chatsIn = (input: { threadId?: string }, out: { hits?: Array<{ threadId?: unknown }> }): string[] =>
  out.hits ? [...new Set(out.hits.map((h) => String(h.threadId)))] : input.threadId === undefined ? [] : [input.threadId];

/** Put around every action that gives rows of the record. */
export const recordNoted =
  <I extends { threadId?: string }, O extends object>(run: (ctx: ChatCtx, input: I) => Promise<O>) =>
  async (ctx: ChatCtx, input: I): Promise<O> => {
    const out = await run(ctx, input);
    if (ctx.principal.kind === "agent" && ctx.actingFor !== undefined)
      await noteSources(
        ctx,
        { agent: ctx.principal.id, asker: ctx.actingFor, places: notePlaces(ctx) },
        behindLines(chatsIn(input, out).map((threadId) => ({ threadId, source: "transcript", author: { kind: "agent" } }))),
      );
    return out;
  };
