// What a Run says about who set it off, kept as its origin.
/** An agent did: by hand, or through an automation it wrote or started. */
export const AGENT_ORIGIN = "agent:";

/** The origin of a Run another automation set off. When an agent was behind that one, it is behind this one too. */
export const causedBy = (automationId: string, byPerson: boolean): string =>
  `${byPerson ? "" : AGENT_ORIGIN}automation:${automationId}`;
