// Per-message recall (spec 2.15): before a turn runs, ask the memory module what it knows that matches the message, as the person who wrote it, and hand the lines to the driver on the turn input.
// A person's own layer is only ever read for that person (the call acts for the asker). A memory that is slow, off or failing never holds a turn up: the turn runs without the lines.
import { asksForWords, recallable } from "../../lib/recall-intent.ts";
import { noteReads } from "../../host/src/seams/answer-reads.ts";
import { behindQuote, perAsker } from "../../host/src/seams/answer-kept.ts";
import type { TeamKnows } from "./team-knows.ts";
import { intoChat } from "./into-chat.ts";
import type { ChatCall } from "./into-chat.ts";
import type { EngineSession, OpenSession, RecallLine, TurnInput } from "../../agent/src/turn-engine/types.ts";

type Call = ChatCall;

const QUOTES = 3;
const QUOTE_CHARS = 320;

interface QuoteRow {
  source: string;
  ref: string;
  text: string;
  author: { kind: string; id: string; name?: string };
  at: number;
  threadTitle?: string;
  threadId: string;
  link: string;
}

/** The agent is handed these lines, so it has read the chats they stand in, and what the lines were made from. Everybody here reads those chats, which is not known of the rest. */
function noteQuoted(input: TurnInput, quotes: readonly QuoteRow[]): void {
  const into = { thread: input.threadId, agent: input.agent.id, asker: input.asker };
  noteReads(into, quotes.map((q) => ({ type: "thread", id: q.threadId })), true);
  noteReads(into, quotes.flatMap(behindQuote).flatMap(perAsker).map(({ type, id, person, opened }) => ({ type, id, ...(opened && person === input.asker ? { opened } : {}) })));
}

/** The lines memory recalls for the message that caused this turn: facts from the pointer and the exact words of past chat lines, both as the asker; none for a wake, a resumed call or a message nobody wrote. */
export async function recallFor(host: Call, input: TurnInput): Promise<RecallLine[]> {
  const call = intoChat(host, input.threadId);
  const t = input.trigger;
  // a greeting, thanks, a few words or an imported session's preamble is not something to recall against: nothing comes back for it, facts or quotes
  if (input.resumed || !t || t.author.kind !== "person" || !recallable(t.body)) return [];
  const facts = (async (): Promise<RecallLine[]> => {
    try {
      const out = (await call(
        "memory.pointer",
        { threadId: input.threadId, agentId: input.agent.id, text: t.body },
        input.asker,
      )) as { lines?: RecallLine[]; locked?: string };
      // the asker's private memory is under their own key and this server does not hold it now: one plain line says so, so "nothing recalled" is not read as "nothing known"
      return [
        ...(out.lines ?? []),
        ...(out.locked ? [{ title: "Private memory locked", fact: out.locked, path: "memory/person" }] : []),
      ];
    } catch {
      return [];
    }
  })();
  // exact words of earlier chats come back only when the person asked to find what was said; otherwise every message would be matched against everything ever typed
  const quotes = (async (): Promise<RecallLine[]> => {
    if (!asksForWords(t.body)) return [];
    try {
      const out = (await call(
        "memory.quote",
        { q: t.body, excludeThreadId: input.threadId, limit: QUOTES, minCoverage: 0.6 },
        input.asker,
      )) as { quotes?: QuoteRow[] };
      noteQuoted(input, out.quotes ?? []);
      return (out.quotes ?? []).map((q): RecallLine => {
        // a quote is one line of the block: its line breaks are written as \n so the words stay exact and a quoted list cannot pass for the block's own lines
        const flat = q.text.replace(/\r?\n/g, "\\n");
        const cut = flat.length > QUOTE_CHARS;
        return {
          kind: "quote",
          ref: q.ref,
          title: q.threadTitle ? `"${q.threadTitle}"` : "an earlier chat",
          fact: cut ? `${flat.slice(0, QUOTE_CHARS)}...` : flat,
          path: q.link,
          sourceLink: q.link,
          by: q.author.id === input.asker ? "you" : (q.author.name ?? q.author.id),
          at: q.at,
          ...(cut ? { cut: true } : {}),
        };
      });
    } catch {
      return [];
    }
  })();
  const [f, q] = await Promise.all([facts, quotes]);
  // What was handed to the model is written down by source id, so the chat can say "Used N memories" and show them. A failing record never holds the turn up.
  const lines = [
    ...f.filter((l) => l.ref).map((l) => ({ kind: "fact" as const, ref: l.ref as string })),
    ...q.filter((l) => l.ref).map((l) => ({ kind: "quote" as const, ref: l.ref as string })),
  ];
  if (lines.length > 0)
    await call(
      "memory.recall.record",
      { threadId: input.threadId, messageId: t.id, agentId: input.agent.id, lines },
      input.asker,
    ).catch(() => undefined);
  return [...f, ...q];
}

/** An OpenSession whose sessions get the recall on every send. */
export function withRecall(open: OpenSession, call: Call, team?: TeamKnows): OpenSession {
  return async (spec) => {
    const session = await open(spec);
    return Object.create(session, {
      send: {
        value: (input: TurnInput) =>
          (async function* () {
            const [remembered, known] = await Promise.all([recallFor(call, input), team?.look(input) ?? []]);
            const lines = [...remembered, ...known];
            for await (const event of session.send(lines.length > 0 ? { ...input, recall: lines } : input)) {
              // a post counts as given once the agent has answered with it: a failed try gets it again
              if (event.type === "done") team?.gave(input, known);
              yield event;
            }
          })(),
      },
    }) as EngineSession;
  };
}
