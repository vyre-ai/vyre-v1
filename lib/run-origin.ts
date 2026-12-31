// What a Run says about who set it off, kept as its origin.
/** An agent did: by hand, or through an automation it wrote or started. */
export const AGENT_ORIGIN = "agent:";

/** A program on the server did, in answer to something else: an agent may stand behind that. */
export const SERVER_ORIGIN = "server";

const WROTE = `${AGENT_ORIGIN}automation:`;
/** True when an agent is at work behind the Run now, not only when a job it once wrote set it off. */
export const agentStarted = (origin: string | undefined): boolean => !!origin?.startsWith(AGENT_ORIGIN) && !origin.startsWith(WROTE);

/** The origin of a Run another automation set off: by persons only, by one an agent wrote a step of, or with an agent at work behind it. */
export const causedBy = (automationId: string, byPerson: boolean, atWork = false): string =>
  atWork ? `${AGENT_ORIGIN}at-work:automation:${automationId}` : byPerson ? `automation:${automationId}` : `${WROTE}${automationId}`;
/** True when the Run was set off by this automation, whoever was behind it. */
export const setOffByItself = (origin: string | undefined, automationId: string): boolean =>
  origin === causedBy(automationId, true) || origin === causedBy(automationId, false) || origin === causedBy(automationId, false, true);

/** The key of a line a Run posts into a chat when an agent was behind that Run: chat counts the line like an agent's answer, so a job and an agent can not keep each other going.
 * `from` is the chat the agent acted in, when known: the line is one round further than that chat stands, wherever it is posted. */
export const agentLineKey = (key: string, from?: string): string => `${key}:by-agent${from ? `:${from}` : ""}`;

/** What such a key says; null for any other key. */
export function readAgentLine(key: string | undefined): { from?: string } | null {
  const found = /:by-agent(?::([A-Za-z0-9_-]+))?$/.exec(key ?? "");
  if (!found) return null;
  return found[1] ? { from: found[1] } : {};
}
