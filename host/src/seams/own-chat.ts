// The chat an agent works in is in front of it without any read. These say who else reads it, as the agent's person may see it.
import { chatAudience, mayBeClosed, readByOthers } from "../../../lib/audience.ts";
import { noteRead } from "./answer-reads.ts";

type Call = Parameters<typeof chatAudience>[0];

/** `as`: calls made as this person. `aloneIn`: was this chat always this person's alone, with agents (daemon/chat-door.ts)? */
export function ownChat(as: (asker: string) => Call, aloneIn: (person: string, thread: string) => boolean) {
  return {
    /** Before an agent writes anywhere: a chat that others read or ever read, or that can no longer be looked up, counts as something it has read. */
    async note(agent: string, asker: string, thread: string): Promise<void> {
      // a chat of one person with their agent stays free; one everybody reads holds nothing closed
      const now = await chatAudience(as(asker), thread);
      if (mayBeClosed(now, asker) || (!now.space && !aloneIn(asker, thread))) noteRead({ thread, agent, asker, resource: { type: "thread", id: thread } }, true);
    },
    /** Is it known that people besides this one read the chat? */
    async othersRead(asker: string, thread: string): Promise<boolean> {
      return readByOthers(await chatAudience(as(asker), thread), asker);
    },
  };
}
