// An agent whose "only these" list still has names from 1.0 has tools off until its owner says yes (modules/agents/handlers/old-names.ts). Under its answer to that owner, the chat shows the same question
// Needs you holds, once per chat. It is the same task, so answering in one place clears both. Whoever else talks to the agent gets no button.
import { meantToDo } from "../../../agent/src/tools/old-names.ts";
import type { AgentPost } from "./bridge.ts";

export interface TurnOnDeps {
  callAs: (cap: string, input: unknown, person: string) => Promise<unknown>;
  postAs: (agentId: string, post: AgentPost) => Promise<unknown>;
  /** The id the post gets: the same words give the same id, so the chat keeps one. */
  idFor: (words: string) => Promise<string>;
}

type Ask = { id: string; state?: string; workingNotes?: Record<string, string>; assigned?: { kind?: string; id?: string } };

export async function offerTurnOn(d: TurnOnDeps, agentId: string, threadId: string, asker: string): Promise<void> {
  const got = (await d.callAs("agents.get", { agentId }, asker)) as { agent?: { ownerId?: string; toolsAllowed?: string[] } } | undefined;
  if (got?.agent?.ownerId !== asker || meantToDo(got.agent.toolsAllowed ?? []).length === 0) return;
  const open = (await d.callAs("tasks.list", { scope: "mine", kinds: ["unblock"], limit: 200 }, asker)) as { tasks?: Ask[] } | undefined;
  const ask = open?.tasks?.find((t) => t.state !== "done" && t.state !== "canceled" && t.workingNotes?.["agents.turn_on"]?.split(",").includes(agentId) === true && t.assigned?.id === asker);
  if (!ask) return;
  await d.postAs(agentId, {
    actingFor: asker,
    threadId,
    body: "",
    mentions: [],
    clientId: await d.idFor(`turn-on|${threadId}|${ask.id}`),
    blocks: [{ type: "turn_status", v: 1, data: { state: "turn_on", taskId: ask.id } }],
  });
}
