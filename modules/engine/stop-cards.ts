// A person pressed Stop while an answer was still being written. A command-line engine hears "this waits for a yes" and writes on, so its cards are no wait of the engine: they are looked up at the
// Gate, the ones this answer raised (this agent, this chat, since it started), and taken back, so a later yes does nothing. A turn parked on its card takes it back itself (engine.ts letGo).
// A request still on its way when Stop is pressed gets its card after that look: the stopped answer is remembered for a few seconds, and such a card is taken back as soon as it is made (gate.requested).
import { noteParked } from "./projections.ts";

type Call = (cap: string, input: unknown) => Promise<unknown>;
interface Held {
  id: string;
  taskId: string;
  principal?: { id?: string };
  askedBy?: { id?: string };
  createdAt: number;
}

/** How long after a Stop a card can still be the stopped answer's: the command-line program needs a moment to go quiet. */
const LATE_MS = 10_000;

interface Stopped {
  call: Call;
  since: number;
  until: number;
}
const stopped = new Map<string, Stopped>();
const keyOf = (threadId: string, agentId: string): string => `${threadId}|${agentId}`;

/** A card with no wait of the engine behind it goes back without waking the agent: nobody turned it down. */
async function takeBack(call: Call, taskId: string): Promise<void> {
  noteParked(taskId);
  await call("tasks.withdraw", { taskId, note: "Stopped before it was answered." });
}

/** The question a stopped answer waits on, or left behind, goes back in its chat. It is taken back for a person: an agent has no access of its own, so a call as the agent is refused. */
export async function takeBackQuestion(call: (cap: string, input: unknown, as?: string) => Promise<unknown>, q: { threadId: string; blockId: string }, person: string): Promise<void> {
  await call("chat.question.withdraw", { threadId: q.threadId, blockId: q.blockId }, person);
}

/** The agent's next answer in this chat has begun: cards from here on are its own. */
export function noteNextAnswer(threadId: string, agentId: string, startedAt: number): void {
  const s = stopped.get(keyOf(threadId, agentId));
  if (s) s.until = Math.min(s.until, startedAt);
}

export const stopCardConsumers = {
  "engine.stop_late_card": {
    on: ["gate.requested"],
    run: async (
      _ctx: unknown,
      event: { at: number; payload: { holdId: string; taskId: string; principal?: { id?: string }; askedBy?: { id?: string } } },
    ): Promise<{ taken: boolean }> => {
      const agentId = (event.payload.askedBy ?? event.payload.principal)?.id;
      const mine = [...stopped].filter(([key, s]) => key.endsWith(`|${agentId}`) && event.at >= s.since && event.at < s.until);
      if (!mine.length) return { taken: false };
      const [, first] = mine[0]!;
      const { threadId } = (await first.call("gate.holds.chat", { holdId: event.payload.holdId })) as { threadId?: string };
      const s = mine.find(([key]) => key === keyOf(threadId ?? "", agentId!))?.[1];
      if (!s) return { taken: false };
      await takeBack(s.call, event.payload.taskId);
      return { taken: true };
    },
  },
};

export async function takeBackCards(call: Call, o: { threadId: string; agentId: string; since: number; now: number }): Promise<void> {
  for (const [key, s] of stopped) if (s.until <= o.now - LATE_MS) stopped.delete(key);
  // before the look: a card saved after it is announced after this, so none falls between the two
  stopped.set(keyOf(o.threadId, o.agentId), { call, since: o.since, until: o.now + LATE_MS });
  const mine: Held[] = [];
  let cursor: string | undefined;
  do {
    const page = (await call("gate.holds.list", { states: ["held"], limit: 200, ...(cursor ? { cursor } : {}) })) as { holds: Held[]; next?: string };
    mine.push(...page.holds.filter((h) => h.createdAt >= o.since && (h.askedBy?.id ?? h.principal?.id) === o.agentId));
    cursor = page.next;
  } while (cursor);
  for (const h of mine) {
    const at = (await call("gate.holds.chat", { holdId: h.id })) as { threadId?: string };
    if (at.threadId !== o.threadId) continue;
    await takeBack(call, h.taskId);
  }
}
