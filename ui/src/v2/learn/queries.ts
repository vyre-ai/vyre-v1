// Every piece of data Skills and Connectors reads, and every action it takes. One list, two kinds:
// a Skill (steps) and a Connector (an app an agent learned, or an MCP server). No item ever carries a secret value.

export type Kind = "app" | "connection" | "skill";
/** inuse is Active, trial is Testing, draft needs a decision, held came from a link and waits, stale is Outdated, retired is Archived */
export type State = "inuse" | "trial" | "draft" | "held" | "stale" | "retired";
export type Reach = "everyone" | "people" | "project" | "me";
export type Effect = "reads" | "writes" | "sends" | "spends" | "changes" | "reaches";

/** A person or an agent; the agent flag decides whether a face is drawn */
export interface Who {
  id: string;
  name: string;
  agent: boolean;
}
/** One step of a skill (check says what is verified), or one tool of a connector (on says whether agents may call it) */
export interface Part {
  name: string;
  effect: Effect;
  check?: string | undefined;
  on?: boolean | undefined;
  note?: string | undefined;
}
export interface Version {
  id: string;
  by: Who;
  when: string;
  why: string;
  before?: string | undefined;
  after?: string | undefined;
}
export interface Suggestion {
  id: string;
  by: Who;
  line: string;
  before: string;
  after: string;
}
export interface UseRow {
  when: string;
  who: string;
  what: string;
  ok: boolean;
  ref: string;
}
export interface AgentSwitch {
  id: string;
  name: string;
  on: boolean;
}
export interface Item {
  /** How many scripts a shared skill brings */
  scripts?: number | undefined;
  id: string;
  kind: Kind;
  name: string;
  line: string;
  by: Who;
  reach: Reach;
  /** The words for who has it, such as "Everyone at Northwind" */
  who: string;
  state: State;
  used: number;
  worked: number;
  failed: number;
  tries?: number | undefined;
  /** "today", "on Thursday", "not yet" */
  last: string;
  idle?: number | undefined;
  retiredOn?: string | undefined;
  why?: string | undefined;
  origin?: "outside" | undefined;
  link?: string | undefined;
  via?: string | undefined;
  moreTools?: number | undefined;
  parts: Part[];
  /** Names only: the Vault items it uses, the hosts it reaches, the other items it uses. Never a value. */
  needs: { keys: string[]; hosts: string[]; knows: string[] };
  agents: AgentSwitch[];
  versions: Version[];
  suggestions: Suggestion[];
  projectCopy?: string | undefined;
  recent?: UseRow[] | undefined;
  /** The one person an item can be sent to */
  peer?: string | undefined;
  /** One line when a connector changed and an agent fixed it */
  changed?: string | undefined;
}
export interface Place {
  org: string;
}
export interface Probe {
  name: string;
  addr: string;
  tools: { name: string; effect: Effect; note?: string }[];
  /** True when the tools are known only after connecting */
  unknown?: boolean | undefined;
}
export interface Done {
  ok: boolean;
  id?: string | undefined;
  msg?: string | undefined;
}

export type Queries = RecordQueries & {
  "learn.place": { in: Record<string, never>; out: Place };
  "learn.skills": { in: Record<string, never>; out: Item[] };
  "learn.connectors": { in: Record<string, never>; out: Item[] };
  "learn.versions": { in: { id: string }; out: Version[] | null };
  "learn.probe": { in: { name: string; addr?: string }; out: Probe };
};
export type Actions = {
  "learn.skill.state": { in: { id: string; state: State; why?: string }; out: Done };
  "learn.skill.decide": { in: { id: string; state: State }; out: Done };
  "learn.connector.state": { in: { id: string; state: State; why?: string }; out: Done };
  "learn.skill.reach": { in: { id: string; reach: Reach; confirmed?: boolean }; out: Done };
  "learn.connector.reach": { in: { id: string; reach: Reach; confirmed?: boolean }; out: Done };
  "learn.skill.agent": { in: { id: string; agents: string[] }; out: Done };
  "learn.tool": { in: { id: string; index: number; on: boolean }; out: Done };
  "learn.skill.restore": { in: { id: string; version: string; previous: boolean }; out: Done };
  "learn.suggestion": { in: { id: string; suggestion: string; take: boolean }; out: Done };
  "learn.say": { in: { id: string; text: string }; out: Done };
  "learn.send": { in: { id: string; mode: "step" | "copy" }; out: Done };
  "learn.connect": { in: { name: string; addr: string; agents: string[] }; out: Done };
  "learn.teach": { in: { agent: string; what: string }; out: Done };
};

/** How an app was learned: the steps, the tools tried, the skill kept, how it mends itself, who may use it */
export interface AppRecord {
  id: string;
  name: string;
  via: "API" | "Browser" | "MCP" | "";
  by: Who;
  head: string;
  gist: string;
  steps: { t: string; d: string }[];
  tools: { name: string; kind: "Read" | "Change"; ask: boolean; calls: number | null; last: string }[];
  toolCount: number;
  /** Names a Vault item the app uses, never its value */
  vault: string;
  skill: { title: string; lines: string[]; more: string[] } | null;
  fix: { text: string; steps: { t: string; d: string }[] } | null;
  use: Who[];
  usenote: string;
  routines: { name: string; line: string; detail: string; ask: boolean }[];
  /** Set while an agent is still learning it: step 1 to 5, then 6 when done */
  learning: { step: number; total: number; tried: number; of: number } | null;
}
export type RecordQueries = {
  "learn.record": { in: { id: string; name?: string | undefined; start?: string[] | undefined }; out: AppRecord | null };
};
