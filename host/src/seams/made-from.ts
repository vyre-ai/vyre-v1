// Words an agent is given that somebody wrote or saved earlier (a memory, a line of an earlier chat) were made from things that were read then. The agent has now read those too, so what it posts next is
// checked against them. One rule for every place that hands out such words.
import { besidesItself, closedReads } from "../../../lib/answer-closed.ts";
import type { ClosedDeps } from "../../../lib/answer-closed.ts";
import { behindQuote, givenTo, perAsker } from "./answer-kept.ts";
import type { Unseen } from "./answer-kept.ts";
import { noteReads } from "./answer-reads.ts";

/** `person`: whom it was read for. `opened`: they could open it then. `unseen`: the fields they did not see then. */
export type Source = { type: string; id: string | null; person: string; opened?: boolean; unseen?: Unseen };
export type Asks = Partial<Pick<ClosedDeps, "mayAll" | "readsChat" | "nothingMissing" | "everyone">> & {
  call?(cap: string, input: unknown): Promise<unknown>;
};

/** What lines quoted from chats were made from: what an agent read for one person stands in a chat that others may open. */
export const behindLines = (lines: ReadonlyArray<Parameters<typeof behindQuote>[0]>): Source[] =>
  lines
    .flatMap(behindQuote)
    .flatMap((r) => besidesItself([r], r.agent))
    .flatMap(perAsker);

/** The ones a reader of this chat may not open. */
export async function closedInChat<R extends Source>(ctx: Asks, reads: readonly R[], threadId: string): Promise<R[]> {
  if (!ctx.mayAll || !ctx.call) return [...reads];
  const d: ClosedDeps = {
    call: (cap, input) => ctx.call!(cap, input),
    mayAll: ctx.mayAll.bind(ctx),
    readsChat: (who, chat) => ctx.readsChat?.(who, chat) === true,
    nothingMissing: (who, record, askers) => ctx.nothingMissing?.(who, record, askers) === true,
    everyone: () => ctx.everyone?.() ?? [],
  };
  const out: R[] = [];
  for (const person of new Set(reads.map((r) => r.person)))
    out.push(...(await closedReads(d, reads.filter((r) => r.person === person), { threadId, asker: person })));
  return out;
}

/** The agent was given words made from these, in each of these places. */
export async function noteSources(
  ctx: Asks,
  to: { agent: string; asker: string; places: readonly string[] },
  given: readonly Source[],
): Promise<void> {
  const sources = [...new Map(given.map((r) => [JSON.stringify([r.type, r.id, r.person, r.opened === true, r.unseen]), r])).values()];
  if (sources.length === 0) return;
  for (const thread of to.places) {
    const into = { thread, agent: to.agent, asker: to.asker };
    // what everybody in the chat may open does not hold back the words while they are written
    const closed = new Set(await closedInChat(ctx, sources, thread));
    const things = (shut: boolean) => sources.filter((r) => closed.has(r) === shut).map((r) => givenTo(to.asker, r));
    noteReads(into, things(true));
    noteReads(into, things(false), true);
  }
}
