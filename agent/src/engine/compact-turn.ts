// The person's Compact on a session's stored log (loop.ts): no model step, the log shortened in place, keeping what they named at the head of the summary, the same mark the automatic
// compaction writes. A generator of the turn's events; it returns whether the log was shortened.
import { invalidateReads } from "../tools/reads-epoch.ts";
import { compact, msgTokens } from "../drivers/api/messages.ts";
import type { Summarize } from "../drivers/api/messages.ts";
import type { Msg } from "../drivers/api/types.ts";
import type { DriverEvent, TurnInput } from "../turn-engine/types.ts";
import { askersOf, chatRows, trusts } from "./rows.ts";
import { conversation as conversationOf, foldedSeq, saidSince } from "./store.ts";
import type { LogKey, LogRow, SessionStore } from "./store.ts";

export async function* compactStored(p: {
  input: TurnInput & { compact: { keep: string } };
  store: SessionStore | undefined;
  key: LogKey;
  stored: readonly LogRow[] | null;
  fixed: number;
  window: number;
  summarize: Summarize | undefined;
  gen: number | undefined;
}): AsyncGenerator<DriverEvent, boolean> {
  const { input, store, key, stored, fixed, window, gen } = p;
  const deps = { summarize: p.summarize };
      {
        if (!store) {
          yield { type: "error", status: 0, code: "engine.compact_unsupported", message: "This chat keeps no log of its own to compact." } as DriverEvent;
          return false;
        }
        // what to compact: the stored log and the chat after it, or, with no log or one that cannot be gone on from (every chat on its first day of this build, or after an
        // erase), the chat itself. The chat rows are written with the mark in one append, so the mark records which messages its summary was made from (cli-sessions.ts covered)
        const trusted = stored !== null && stored.length > 0 && trusts(stored, input);
        const fresh = trusted ? chatRows(input, stored!) : chatRows(input);
        const have = [...(trusted ? stored! : []), ...fresh];
        const messages = conversationOf(have);
        const c = messages.length === 0 ? null : await compact(fixed, messages, window, deps.summarize, input.compact.keep, true);
        if (c === null || c.dropped === 0) {
          yield { type: "error", status: 0, code: "engine.nothing_to_compact", message: "There is nothing in this chat to compact yet." } as DriverEvent;
          return false;
        }
        const tokens = (ms: readonly Msg[]): number => ms.reduce((n, m) => n + msgTokens(m), fixed);
        try {
          // on a shared log the summary may hold what another person's turn read: the mark names whose results it was made from, so screenFor shows it to them only
          await store.append(
            key,
            [...fresh, { kind: "mark", base: c.messages, chatSeq: foldedSeq(have), said: saidSince(have), askers: askersOf(have, input.asker) }],
            gen,
          );
        } catch {
          yield {
            type: "error",
            status: 0,
            code: "engine.compact_failed",
            message: "The chat could not be compacted: its saved conversation could not be written. Nothing changed; try again.",
          } as DriverEvent;
          return false;
        }
                invalidateReads(input.turnId);
        yield { type: "block", kind: "compacted", payload: { before: tokens(messages), after: tokens(c.messages) } };
        yield { type: "done" };
        return true;
      }
}
