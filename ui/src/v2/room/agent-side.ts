// Your chat with one agent has the same list beside it as a project: the chat itself first, then its threads.
import { deviceZone, offsetMinAt } from "../../../../lib/zones.ts";
import type { Thread } from "./queries.ts";
import type { SurfaceData } from "../surface.ts";

export interface Beside {
  agent: string;
  /** The chat first (main), then its threads. */
  threads: Thread[];
}

export const agentThreadsQuery = (agent: string, name: string, now: number): { name: string; input: unknown } => ({ name: "room.agent.threads", input: { agentId: agent, name, tzOffsetMin: offsetMinAt(now, deviceZone()) } });

/** What stands beside a chat opened on its own, or null: it is not your one chat with an agent, nor one of its threads. Which chat is which is the server's to say. */
export async function besideAgent(data: SurfaceData, listed: readonly Thread[], chat: string, people: ReadonlyMap<string, { name: string; agent?: boolean | undefined }>, now: number): Promise<Beside | null> {
  const agents = listed.find((t) => t.id === chat)?.faces.filter((f) => people.get(f)?.agent) ?? [];
  const agent = agents.length === 1 ? agents[0]! : null;
  if (agent === null) return null;
  const q = agentThreadsQuery(agent, people.get(agent)?.name ?? "", now);
  const threads = await data.get(q.name, q.input).then((r) => r as Thread[], () => null); // standard-ok: a server or a guest that lists none leaves the chat as it was
  return threads?.[0]?.main && threads.some((t) => t.id === chat) ? { agent, threads } : null;
}

/** Is this chat your one chat with an agent? It is not renamed. */
export const agentMain = (mate: string | undefined, threads: readonly Thread[], chat: string): boolean => mate !== undefined && threads.some((t) => t.main && t.id === chat);
