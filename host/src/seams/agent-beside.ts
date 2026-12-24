// Somebody's own agent, brought into a chat with others, answers them there for as long as a person who may use it is still in that chat. This finds that person.
export interface AgentBesidePorts {
  /** The chat this one replies in, if any. */
  parentOf(threadId: string): string | null;
  /** Does the agent sit in this chat itself? */
  sits(threadId: string, agentId: string): boolean;
  /** The people in this chat itself. */
  people(threadId: string): readonly string[];
  /** The person the agent belongs to; undefined for an agent that is not there. */
  ownerOf(agentId: string): string | undefined;
  mayUse(person: string, agentId: string): boolean;
  /** Is this the chat of a channel everybody can open? */
  inOpenChannel(threadId: string): boolean;
}

export function agentPersonIn(d: AgentBesidePorts, threadId: string, agentId: string): string | undefined {
  const chain: string[] = [];
  for (let id: string | null = threadId; id !== null && !chain.includes(id) && chain.length < 8; id = d.parentOf(id)) chain.push(id);
  if (!chain.some((id) => d.sits(id, agentId))) return undefined;
  const root = chain[chain.length - 1]!;
  const there = d.people(root).find((p) => p.startsWith("usr_") && d.mayUse(p, agentId));
  if (there !== undefined) return there;
  // an open channel does not list everybody who is in it: there it is the agent's own person
  if (!d.inOpenChannel(root)) return undefined;
  const owner = d.ownerOf(agentId);
  return owner !== undefined && d.mayUse(owner, agentId) ? owner : undefined;
}
