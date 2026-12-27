// Who changed the AI model of an agent, from the event history, for the server's own clean-up of old choices (modules/chat/handlers/others-picks.ts).
// It reads this one kind of event and hands on four words of each. It is no capability: nobody can ask for it from outside, and what a person or an agent may read of the history is decided where it always was
// (events-ports.ts).
import type { ReadQuery, StoredEvent } from "../../../kernel/src/log/types.ts";

export interface ModelChange {
  threadId: string;
  agentId: string;
  model: string;
  /** who changed it: a person, an agent, or a service of the server */
  by: string;
}
export type ModelHistory = () => Promise<ModelChange[]>;

const PAGE = 1000;

/** Every change, oldest first. An entry that is erased or closed says nothing and is left out; a history that can not be read throws. */
export function createModelHistory(read: (q: ReadQuery) => Promise<StoredEvent[]>): ModelHistory {
  return async () => {
    const out: ModelChange[] = [];
    for (let after = 0; ; ) {
      const page = await read({ after, limit: PAGE, type: "agent.model_changed" });
      for (const e of page) {
        const c = changeIn(e);
        if (c) out.push(c);
      }
      if (page.length < PAGE) return out;
      after = page[page.length - 1]!.seq;
    }
  };
}

function changeIn(e: StoredEvent): ModelChange | null {
  if (e.enc > 0) return null;
  const p = JSON.parse(new TextDecoder().decode(e.payload)) as Partial<Record<keyof ModelChange, unknown>> | null;
  const { threadId, agentId, model, by } = p ?? {};
  return typeof threadId === "string" && typeof agentId === "string" && typeof model === "string" && typeof by === "string" ? { threadId, agentId, model, by } : null;
}
