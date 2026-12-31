// The Chief of Staff speaks up. For each person who turned the daily look on, in their daytime and with no screen open: run the look as that person, then write its best line
// into their own chat with their Chief of Staff. One message a day, nothing when there is nothing. It reads only what the person would by opening Home.
import { mintUuid } from "../../../lib/ids.ts";
import type { ModuleHooks } from "../daemon/consumers.ts";

export interface CosMorningDeps {
  call(name: string, input: unknown): Promise<unknown>;
  asPerson(cap: string, input: unknown, person: string): Promise<unknown>;
  active(person: string): boolean;
  /** The chat has read words from outside: what is sent from it then waits for a yes. Throws when that cannot be saved. */
  mark(threadId: string): Promise<void>;
  warn(msg: string, attrs: Record<string, unknown>): void;
}

type Idea = { ideaId: string; text: string; why: string; url?: string; mark?: string };

export async function speakUp(d: CosMorningDeps): Promise<string[]> {
  const told: string[] = [];
  const { people } = (await d.call("agents.look_due", {})) as { people: string[] };
  for (const person of people) {
    if (!d.active(person)) continue;
    // one person whose look fails (no AI account answering, a fault) holds nobody else back
    try {
      await d.asPerson("agents.look.run", { idempotencyKey: mintUuid() }, person);
      const got = (await d.asPerson("agents.look.get", {}, person)) as { on: boolean; ideas: Idea[] };
      const idea = got.on ? got.ideas.find(i => !i.mark) : undefined;
      if (!idea) continue;
      // the run takes a while: someone removed or suspended meanwhile is told nothing
      if (!d.active(person)) continue;
      // claimed before it is written: two passes at once make one message
      const { agentId, agentName } = (await d.call("agents.look_claim", { personId: person })) as { agentId?: string; agentName?: string };
      if (!agentId) continue;
      try {
        // the line is written from what a web search returned: the chat is marked first, so it is never there unmarked
        const { threadId } = (await d.call("chat.cos_chat", { person, agentId, agentName })) as { threadId: string };
        await d.mark(threadId);
        await d.call("chat.cos_say", { threadId, person, agentId, text: idea.text, ideaId: idea.ideaId, why: idea.why, ...(idea.url ? { url: idea.url } : {}) });
      } catch (e) {
        await d.call("agents.look_unclaim", { personId: person });
        throw e;
      }
      told.push(person);
    } catch (e) {
      d.warn("agents: the Chief of Staff could not speak up", { personId: person, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return told;
}

export const cosMorning = (d: CosMorningDeps): ModuleHooks => ({
  module: "agents",
  consumers: [],
  periodic: [{ name: "agents.cos_morning", module: "agents", everyMs: 5 * 60_000, immediate: true, run: () => speakUp(d) }],
});
