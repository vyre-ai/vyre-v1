// What a Run says about who set it off, kept as its origin.
/** An agent did: by hand, or through an automation it wrote or started. */
export const AGENT_ORIGIN = "agent:";

/** The origin of a Run another automation set off. When an agent was behind that one, it is behind this one too. */
export const causedBy = (automationId: string, byPerson: boolean): string =>
  `${byPerson ? "" : AGENT_ORIGIN}automation:${automationId}`;

/** The key of a line a Run posts into a chat when an agent was behind that Run: chat counts the line like an agent's answer, so a job and an agent can not keep each other going.
 * `from` is the chat the agent acted in, when known: the line is one round further than that chat stands, wherever it is posted. */
export const agentLineKey = (key: string, from?: string): string => `${key}:by-agent${from ? `:${from}` : ""}`;

/** What such a key says; null for any other key. */
export function readAgentLine(key: string | undefined): { from?: string } | null {
  const found = /:by-agent(?::([A-Za-z0-9_-]+))?$/.exec(key ?? "");
  if (!found) return null;
  return found[1] ? { from: found[1] } : {};
}
