// What an agent row says it is, for code that reads agents.list or agents.get. The `kind` column decides (hole 18); the role line is words a person edits. A server from before the column sends no kind,
// so there, and only there, the old role word still finds the assistant while a newer app talks to an older server.
export interface AgentKindRow {
  kind?: string | undefined;
  role?: string | undefined;
}

export const isAssistantRow = (a: AgentKindRow): boolean =>
  a.kind === undefined ? a.role === "assistant" : a.kind === "assistant";

/** What a screen holds as the person's own agent when they have none. Nothing is ever sent to it. */
export const NO_AGENT_ID = "assistant";
/** The plain line a screen says then. */
export const NO_AGENT_LINE = "You have no agent yet. Make one in Team.";

/** The agent a screen means by "your agent": their Chief of Staff, else (an older server says no chief) the row of kind assistant. Pass only the person's own rows. */
export const chiefRow = <T extends AgentKindRow & { chief?: boolean | undefined }>(rows: readonly T[]): T | undefined =>
  rows.find((a) => a.chief === true) ?? rows.find(isAssistantRow);
