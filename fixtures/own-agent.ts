// Vyre makes no agent for anybody, so a test person who needs their own agent makes one and marks it their Chief of Staff, as the first start does. Safe to call twice.
// Two agents in a Space can not have one name, so the end of the person's id is in it.
// A browser walk calls it before it opens the app: without an agent the first start stands where the app should.
type Ask = (cap: string, input: Record<string, unknown>) => Promise<unknown>;

export async function ownAgent(ask: Ask): Promise<string> {
  const me = ((await ask("identity.whoami", {})) as { principal: { id: string } }).principal.id;
  const has = ((await ask("agents.assistant_of", { personId: me })) as { agentId?: string }).agentId;
  if (has) return has;
  const made = (await ask("agents.create", { name: `Juno ${me.slice(-4)}`, role: "Chief of Staff", sharing: "me", idempotencyKey: `own-agent-${me}` })) as { agent?: { agentId: string } };
  if (!made.agent) throw new Error(`the person could not make their own agent: ${JSON.stringify(made)}`);
  await ask("agents.set_chief", { agentId: made.agent.agentId, idempotencyKey: `own-chief-${me}` });
  return made.agent.agentId;
}
