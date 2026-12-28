// Who an agent's own folder belongs to. One place says it, for the access rule and for what happens when a person leaves.

/** Why an agent stopped when the person it belonged to is no longer here. The agents module writes it, the engine reads it. */
export const OWNER_LEFT = "The owner left this Space";
/** How the id of a question about an agent that lost its person begins (modules/agents/left-behind.ts). Its item is for the one person it asks. */
export const LEFT_ASK = "lft_";
/** The same for the word that a fresh start of the Space is stuck (modules/agents/handlers/fresh-start-stuck.ts): it can name an agent that is being deleted. */
export const FRESH_STUCK = "fst_";
/** The same for the question whether goals that share a folder get their own (modules/goals/handlers/shared-folder.ts): it carries the titles of goals and the names of people. */
export const FOLDER_ASK = "gfo_";

export interface HomeFacts {
  kind: string;
  runtime: string;
  /** somebody other than its person and the agent itself holds a grant on the agent */
  sharedBeyondOwner: boolean;
  /** the project or chat it was made for, when it was made for one */
  madeFor?: string;
}

/** The agent is one person's alone: their Assistant, an app they connected, or an agent they keep to themselves. Its folder is open to that person and the agent, and it ends with them. */
export function belongsToOnePerson(a: HomeFacts): boolean {
  if (a.kind === "assistant" || a.runtime === "outside") return true;
  return a.kind === "agent" && a.madeFor === undefined && !a.sharedBeyondOwner;
}

/** Who the agent is given to besides its person and itself: a person, a group, a project or everybody. Fills sharedBeyondOwner. Keys are the access layer's "kind:id". */
export function givenToOthers<G extends { key: string }>(grants: readonly G[], ownerId: string, agentId: string): G[] {
  const own = [`actor:${ownerId}`, `person:${ownerId}`, `actor:${agentId}`, `agent:${agentId}`];
  return grants.filter((g) => !own.includes(g.key));
}
