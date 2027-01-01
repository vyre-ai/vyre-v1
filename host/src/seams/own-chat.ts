// The chat an agent works in is in front of it without any read. These say who else reads it, as the agent's person may see it.
import { chatAudience, mayBeClosed, readByOthers } from "../../../lib/audience.ts";
import { noteRead } from "./answer-reads.ts";
import { closedReads, readersOf } from "../../../lib/answer-closed.ts";
import type { ClosedDeps, Thing } from "../../../lib/answer-closed.ts";
import { turns } from "./others-first.ts";
import { namedThere } from "./shared-open.ts";
import type { NamedDeps } from "./shared-open.ts";

type Call = Parameters<typeof chatAudience>[0];

/** `as`: calls made as this person. `aloneIn`: was this chat always this person's alone, with agents (daemon/chat-door.ts)? `own`: a call on somebody's own access, and where an automation was made. `rule`: what the answer check asks about each reader (lib/answer-closed.ts). */
export function ownChat(as: (asker: string) => Call, aloneIn: (person: string, thread: string) => boolean, rule: Omit<ClosedDeps, "call">, own: Pick<NamedDeps, "callAs" | "madeIn">) {
  const closed = (asker: string, thread: string, things: Thing[]): Promise<Thing[]> =>
    closedReads({ ...rule, turn: turns(), call: (cap, input) => as(asker)(cap, input) }, things, { threadId: thread, asker });
  const readers = (asker: string, thread: string): Promise<string[] | null> => readersOf({ ...rule, call: (cap, input) => as(asker)(cap, input) }, thread, asker);
  return {
    /** Before an agent writes anywhere: a chat that others read or ever read, or that can no longer be looked up, counts as something it has read. */
    async note(agent: string, asker: string, thread: string): Promise<void> {
      // a chat of one person with their agent stays free; one everybody reads holds nothing closed
      const now = await chatAudience(as(asker), thread);
      if (mayBeClosed(now, asker) || (!now.space && !aloneIn(asker, thread))) noteRead({ thread, agent, asker, resource: { type: "thread", id: thread } }, true);
    },
    /** Which of these may somebody in the chat not open? The same rule the posted answer is held to. */
    closed,
    /** The same for a thing access can not judge by its id: a goal, a post, an event (seams/shared-open.ts). */
    named: (asker: string, thread: string, id: string) => namedThere({ ...own, closed, readers }, asker, thread, id),
    /** Does this person alone read the chat, now and always so far? False whenever that can not be worked out. */
    async readAlone(asker: string, thread: string): Promise<boolean> {
      try {
        if (!aloneIn(asker, thread) || !rule.everyone || !rule.readsChat) return false;
        const a = await chatAudience(as(asker), thread);
        if (a.space || a.project !== undefined || a.invite === true || a.people.length !== 1 || a.people[0] !== asker) return false;
        const chat = { type: "thread", id: thread };
        // the chat's own rule says who is let in (daemon/chat-door.ts); a role in the Space is not being let in
        return rule.everyone().every((p) => p === asker || !rule.readsChat!([p], chat));
      } catch {
        return false;
      }
    },
    /** Is it known that people besides this one read the chat? */
    async othersRead(asker: string, thread: string): Promise<boolean> {
      return readByOthers(await chatAudience(as(asker), thread), asker);
    },
  };
}
