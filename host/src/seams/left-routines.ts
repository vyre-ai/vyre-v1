// Which routines of a person who goes somebody else may take over. What a routine says was only ever shown to the person who set it, so it goes on only where its agent is the team's and the one who gets it
// can open that agent. A routine on an agent that is one person's, or that only some people know, stops with the person who set it: nobody is given it, and it is not counted.
import { belongsToOnePerson, givenToOthers } from "../../../lib/agent-home.ts";
import { nextForClosed } from "./chat-agents.ts";
import type { PeopleDeps } from "./people.ts";

/** A routine and the agent it runs on, as the agents module answers it (agents.owned_by). `ownerId` is whose agent it is now. */
export interface RoutineOn {
  routineId: string;
  agentId: string;
  ownerId: string;
  folderId: string;
  kind: string;
  runtime: string;
  madeFor?: string;
  chatId?: string;
}
type Person = NonNullable<Parameters<PeopleDeps["call"]>[2]>;

/** The ids of the routines this person may be given. Nobody named: none. `strict` (a removal): who is left in a chat has to be known, or it fails. */
export async function routinesFor(
  d: Pick<PeopleDeps, "call" | "reads" | "warn" | "access">,
  receiver: Person | undefined,
  routines: readonly RoutineOn[],
  strict = false,
): Promise<string[]> {
  if (!receiver) return [];
  const agents = new Map(routines.map((r) => [r.agentId, r]));
  const open = new Set<string>();
  for (const a of agents.values()) {
    const sharedBeyondOwner = givenToOthers(d.access().grantsOn(a.agentId) ?? [], a.ownerId, a.agentId).length > 0;
    if (belongsToOnePerson({ ...a, sharedBeyondOwner })) continue;
    if ((await nextForClosed(d, a.ownerId, [a], strict)).has(a.agentId)) continue;
    if (await d.reads?.("agents.get", { agentId: a.agentId }, receiver)) open.add(a.agentId);
  }
  return routines.filter((r) => open.has(r.agentId)).map((r) => r.routineId);
}
