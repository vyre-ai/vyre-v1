// The shapes Automations (the run surface) reads and writes. Words on screen follow L55 and L59; a money total is shown only above zero.

export type AgentKey = string;

export interface Project {
  id: string;
  n: string;
  num: string;
  lead: AgentKey;
}

export interface Step {
  /** Its id in a kept automation: a test says what each step came to by it. */
  id?: string;
  t: string;
  /** 1 when the step runs the same way every time ("Exact"); 0 when an agent decides. */
  ex: 0 | 1;
  s?: string;
  c?: number;
  same?: number;
  rule?: string;
  exactText?: string;
  mk?: string;
  made?: 1 | 0;
  cost?: string;
}

export interface Steps {
  who?: string;
  sentence?: string;
  trigger?: string;
  list: Step[];
}

export interface Tick {
  t: string;
  /** Position in the last 24 hours, 0 to 1. */
  x: number;
  day: string;
  text: string;
  bad?: boolean;
}

/** A past run: [when, result, mark] with mark 'bad' or 'fix' (amber) or '' */
export type HistRow = [string, string, string?];
/** A run on the Runs tab: [when, result, state] with state 'failed', 'held' or '' */
export type RunRow = [string, string, string];

export interface Spend {
  total: string;
  by: Array<[string, string]>;
}

export interface Loop {
  /** From the product: its page says who keeps it, or that no agent does. */
  kept?: boolean;
  /** The product's ids of the rows of `hist`, so a press can open that run. */
  runIds?: string[];
  /** Whose it is: with no agent named, their Assistant keeps it. */
  owner?: string;
  id: string;
  /** The project (group) the automation sits in. */
  p: string;
  tl: string;
  n: string;
  when: string;
  a: AgentKey;
  last: string;
  /** why the last run failed, in words; absent when it did not */
  failed?: string;
  next: string;
  uses: string;
  ticks: Tick[];
  hist: HistRow[];
  sum?: string;
  steps?: Steps;
  spend?: Spend;
  long?: boolean;
  runs?: RunRow[];
  kind?: string;
  addr?: string;
  nh?: number;
  histLabel?: string;
  ev?: boolean;
  out?: boolean;
  idle?: string;
  vault?: boolean;
  fixed?: boolean;
  stuck?: boolean;
  missed?: boolean;
  cause?: boolean;
  labelNote?: string;
  note?: string;
  script?: string;
  whenHtml?: string;
  editable?: boolean;
  paused?: boolean;
  /** A shared one: turning it on lets it read what its steps name, and the person sees that first. */
  shared?: boolean;
  reads?: string[];
  /** [runs this month, needed approval, failed, steps] */
  nums?: [number, number, number, number];
  batch?: { head: string; calls: Array<[string, string, string, string]> };
}

export interface Agent {
  k: AgentKey;
  role: string;
  since: string;
  ctx: number;
  subs: Array<[string, string, string, number]>;
}

export interface RestItem {
  id: string;
  n: string;
  t: string;
  am?: 1;
  done?: boolean;
  acts: Array<[string, string]>;
}

export type Fail = 'limit' | 'slept' | 'cause' | 'broke' | null;

export interface Board {
  projects: Project[];
  loops: Loop[];
  agents: Agent[];
  templates: string[];
  fail: Fail;
  rest?: RestItem[];
  paced?: boolean;
  /** The reading under the timeline starts on this tick. */
  sel?: { l: string; i: number } | null;
  /** The part of the last 24 hours the Mac slept, as fractions 0 to 1. */
  slept?: { from: number; to: number } | null;
}

export interface Understood {
  wt?: boolean;
  ev?: string;
  app1?: string;
  app2?: string;
  what?: string;
  a: AgentKey;
  w: string;
  when: string;
  tell: string;
  name: string;
  tl: string;
  next: string;
  uses: string;
}
