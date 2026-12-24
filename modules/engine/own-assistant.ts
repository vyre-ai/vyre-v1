// A person's own Assistant, called by name in a channel or project chat it is not in, still answers them (lead, 24 Dec 2026). It comes into the one thread under that message and takes no place
// in the chat itself. Every other agent answers only where it was added: nobody but its person brings an Assistant anywhere this way.
import type { RouteMention } from "../../lib/route.ts";

type Call = (cap: string, input: unknown) => Promise<unknown>;

/** The writer's own Assistant when this message calls it, else nothing. */
export async function calledAssistant(call: Call, personId: string, mentions: readonly RouteMention[]): Promise<string | undefined> {
  if (!mentions.some((m) => m.kind === "agent")) return undefined;
  const own = ((await call("agents.assistant_of", { personId })) as { agentId?: string } | null)?.agentId;
  return own !== undefined && mentions.some((m) => m.kind === "agent" && m.id === own) ? own : undefined;
}
