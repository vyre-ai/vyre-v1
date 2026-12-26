// Per-message recall (spec 2.15): before a turn runs, ask the memory module what it knows that matches the message, as the person who wrote it, and hand the lines to the driver on the turn input.
// A person's own layer is only ever read for that person (the call acts for the asker). A memory that is slow, off or failing never holds a turn up: the turn runs without the lines.
import { asksForWords, wordsToRecall } from "../../lib/recall-intent.ts";
import { noteReads } from "../../host/src/seams/answer-reads.ts";
import { behindQuote, perAsker } from "../../host/src/seams/answer-kept.ts";
import type { TeamKnows } from "./team-knows.ts";
import { CLI_DRIVERS } from "./node-turns.ts";
import { instructionIn } from "./handlers/routine-run.ts";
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

/**
 * What memory is asked with: the message that caused the turn, whoever wrote it; for a planned job, its own instruction. A turn that only goes on (an approval came, a wait ended) is told again
 * what the person's last message brought when the agent no longer has it, and nothing otherwise.
 */
function asksWith(input: TurnInput, again: boolean): string {
  if (!input.resumed && input.trigger) return input.trigger.body;
  // one note at a time: joined, the words of a stranger or of a mail would pass for the end of the job before them
  const job = input.resumed ? "" : (input.notes ?? []).map(instructionIn).filter((x) => x !== "").join("\n\n");
  if (job !== "") return job;
  return again ? (input.history.findLast((m) => m.author.kind === "person" && m.author.id === input.asker)?.body ?? "") : "";
}

/** The lines memory recalls for this turn: facts from the pointer and, for a person's message, the exact words of past chat lines, both as the asker.
 * `again`: also what this agent was told before in this chat. */
export async function recallFor(host: Call, input: TurnInput, again = false): Promise<RecallLine[]> {
  const call = intoChat(host, input.threadId);
  const t = input.trigger;
  // a greeting, thanks or an imported session's preamble is not something to recall against: nothing comes back for it, facts or quotes
  const words = wordsToRecall(asksWith(input, again));
  if (words === "") return [];
  const theirs = !input.resumed && t?.author.kind === "person" ? t.body : "";
  const facts = (async (): Promise<RecallLine[]> => {
    try {
      const out = (await call(
        "memory.pointer",
        { threadId: input.threadId, agentId: input.agent.id, text: words, ...(again ? { again } : {}) },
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
    if (!asksForWords(theirs)) return [];
    try {
      const out = (await call(
        "memory.quote",
        { q: theirs, excludeThreadId: input.threadId, limit: QUOTES, minCoverage: 0.6 },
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
  // a turn no message started has no message to show them at
  if (lines.length > 0 && t && !input.resumed)
    await call(
      "memory.recall.record",
      { threadId: input.threadId, messageId: t.id, agentId: input.agent.id, lines },
      input.asker,
    ).catch(() => undefined);
  return [...f, ...q];
}

/** Agents in chats remembered as having answered; past this the oldest is forgotten, which only means it is told once more. */
const ANSWERED = 2_000;

/**
 * An OpenSession whose sessions get the recall on every send. Memory gives a thing once, and that may only count when the agent still has it: its program is the same one that answered last time.
 * After a failed or stopped try, a shortened chat, a new program or a restart it is given again, and always to an engine that is sent the chat anew each time (the chat's messages do not hold these lines).
 */
export function withRecall(open: OpenSession, call: Call, team?: TeamKnows): OpenSession {
  const answered = new Set<string>();
  return async (spec) => {
    const session = await open(spec);
    // a one-off job of the server (learning, upkeep): its prompt is not something a person said
    if (spec.lean) return session;
    // what an engine keeps, it keeps for one agent, one chat and one person
    const keeps = CLI_DRIVERS.has(spec.account?.driver ?? "");
    return Object.create(session, {
      send: {
        value: (input: TurnInput) =>
          (async function* () {
            const who = `${input.threadId} ${input.agent.id} ${input.asker}`;
            const has = keeps && session.warm && answered.has(who);
            answered.delete(who);
            let shortened = false;
            const [remembered, known] = await Promise.all([recallFor(call, input, !has), team?.look(input) ?? []]);
            const lines = [...remembered, ...known];
            for await (const event of session.send(lines.length > 0 ? { ...input, recall: lines } : input)) {
              // a post counts as given once the agent has answered with it: a failed try gets it again
              if (event.type === "done") team?.gave(input, known);
              if (event.type === "block" && event.kind === "compacted") shortened = true;
              if (event.type === "done" && !shortened) {
                answered.add(who);
                if (answered.size > ANSWERED) answered.delete(answered.values().next().value as string);
              }
              yield event;
            }
          })(),
      },
    }) as EngineSession;
  };
}
