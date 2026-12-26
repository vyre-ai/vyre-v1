// The end of an answer, before it is saved. When the host wires `checkDone`, a finished answer is compared once with what is really there. If it does not fit, the agent gets a note and writes the answer again in the
// same turn; what it writes then is the answer. It is asked once, never in a circle: `last` says that the next words go out as they are.
import type { StoredMessage } from "./types.ts";

export interface DoneCheck {
  threadId: string;
  turnId: string;
  agentId: string;
  asker: string;
  /** what the person wrote since this agent's last answer; empty when it was not a person who started this */ asked: string;
  reply: string;
  /** the answer goes out now, whatever the check finds */ last: boolean;
}
/** The note for the agent, or null when the answer fits or the check is not sure. */
export type CheckDone = (q: DoneCheck) => Promise<string | null>;

/** Who the note is from. Not a person: it gives no permission and is no request. */
const CHECKER = { kind: "agent" as const, id: "Vyre" };
const CHECK = "check:";
export const isCheckNote = (m: StoredMessage): boolean => m.author.kind === "agent" && m.author.id === CHECKER.id && m.id.startsWith(CHECK);

export function createFinish(check: CheckDone | undefined, who: Omit<DoneCheck, "reply" | "last" | "asked">, asked: () => string) {
  // only an answer to a person is checked
  const on = check !== undefined && who.asker.startsWith("usr_");
  let before: string | null = null;
  let mark = -1;
  const ask = async (reply: string, last: boolean): Promise<string | null> => {
    if (!on || reply.trim() === "") return null;
    try {
      return await check!({ ...who, asked: asked(), reply, last });
    } catch {
      return null; // a check that fails says nothing: the answer goes out as it was written
    }
  };
  return {
    on,
    /** The answer is written: the note that sends the agent back, or null. */
    async first(reply: string): Promise<StoredMessage | null> {
      const note = await ask(reply, false);
      if (note === null) return null;
      before = reply;
      return { id: `${CHECK}${who.turnId}`, threadId: who.threadId, threadSeq: 0, author: CHECKER, mentions: [], depth: 0, body: note };
    },
    /** The agent has the note from this step on. */
    began(step: number): void {
      mark = step;
    },
    /** It was sent back and the engine broke off before it did or wrote anything. */
    brokeOff: (reply: string, step: number): boolean => before !== null && step === mark && reply.trim() === "",
    /** The answer that counts: the one written again, or the first when nothing new came. */
    async settle(reply: string): Promise<string> {
      if (before === null) return reply;
      const now = reply.trim() === "" ? before : reply.trimStart();
      await ask(now, true);
      return now;
    },
  };
}
