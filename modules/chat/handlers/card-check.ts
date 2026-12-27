// What an agent puts in a chat itself (a message of its own, other words in one it wrote, a title, a question, a plan, a task or a note with a poke) is its words, shown to everyone there. If the turn read something one of them may not open, it is not put there:
// the agent says it in its answer, which goes to the person it works for privately (modules/engine/answer-audience.ts). Vyre posting an answer it has already checked carries no turn thread.
import { peekReads, readPlace } from "../../../host/src/seams/answer-reads.ts";
import { closedDetails, theirsToGive } from "../../../lib/closed-words.ts";
import { besidesItself, closedReads } from "../../../lib/answer-closed.ts";
import { pastOwnChat } from "../../../lib/own-project.ts";
import { raise } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

/** `words`: the words of its own in the call, where it can go without; with none there is nothing to refuse. */
export function refuseClosedWords<I extends { threadId: string }, O>(
  inner: (ctx: ChatCtx, input: I) => Promise<O>,
  words?: (input: I) => string | undefined,
): (ctx: ChatCtx, input: I) => Promise<O> {
  return async (ctx, input) => {
    if (words !== undefined && !words(input)?.trim()) return inner(ctx, input);
    const asker = ctx.actingFor;
    const place = readPlace(ctx);
    const reads = ctx.principal.kind === "agent" && asker !== undefined && place !== undefined ? besidesItself(peekReads(place, ctx.principal.id, asker), ctx.principal.id) : [];
    if (asker !== undefined && reads.length > 0)
      if (await closedTo(ctx, input.threadId, asker, reads, place))
        raise(
          ctx,
          "validation.precondition_failed",
          "Some of what you used is not open to everyone in this chat, so it can not be posted here. Write it in your answer instead: it reaches the person privately. A new chat starts clean.",
          closedDetails(await theirsToGive(ctx, reads, asker)),
        );
    // a step of an automation posts as a person, with words an agent chose: they are held to what that agent had read
    for (const { person, reads } of ctx.stepRead ?? [])
      if (await closedTo(ctx, input.threadId, person, reads))
        raise(
          ctx,
          "validation.precondition_failed",
          "An agent wrote this message after reading something that not everyone in this chat may open, so it was not posted.",
          { reason: "not_open_to_everyone" },
        );
    return inner(ctx, input);
  };
}

/** Is any of this closed to somebody who reads the chat, besides the person the agent works for? `home`: the chat the agent works in; when its person is alone there with agents, that chat itself does not count (lib/own-project.ts). */
async function closedTo(ctx: ChatCtx, threadId: string, asker: string, reads: Parameters<typeof closedReads>[1], home?: string): Promise<boolean> {
  const call = ctx.call;
  const closed = await closedReads(
    {
      call: (cap, i) => (call ? call(cap, i) : Promise.reject(new Error("no way to ask who reads this chat"))),
      ...(ctx.mayAll ? { mayAll: ctx.mayAll.bind(ctx) } : {}),
      ...(ctx.readsChat ? { readsChat: ctx.readsChat.bind(ctx) } : {}),
      ...(ctx.nothingMissing ? { nothingMissing: ctx.nothingMissing.bind(ctx) } : {}),
      ...(ctx.everyone ? { everyone: ctx.everyone.bind(ctx) } : {}),
    },
    reads,
    { threadId, asker },
    (readers) => (ctx.members ? pastOwnChat(ctx, { home, asker }, readers, reads) : reads), // without the list of members a guest would pass for one
  );
  return closed.length > 0;
}
