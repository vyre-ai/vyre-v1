// The shapes of "how the agents are getting better".

/** [name, detail, kind, id]: a press that opens `kind`. */
export type Known = [string, string, string, string];
/** [name, why it was set up] */
export type SetUp = [string, string];
/** [rule, date] */
export type Rule = [string, string];

export interface GrowAgent {
  name: string;
  role: string;
  /** How many times less it asks than a month ago. */
  ask: number;
  head: string;
  /** From, to. */
  first: [number, number];
  asks: [number, number];
  /** Seven weekly points for each trend line. */
  sf: number[];
  sa: number[];
  knows: Known[];
  /** The agent's skills: [name, detail, kind, id]. A lesson is a line inside a skill or a connector, not a thing of its own. */
  skills: Known[];
  set: SetUp[];
  rules: Rule[];
  sum: string;
}
export interface Grow {
  order: string[];
  agents: Record<string, GrowAgent>;
  teamLead: string;
}
