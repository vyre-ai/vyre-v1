// Everything the ledger (Activity) reads and does: one day's line, a task and every act in it, what the team has learned, and how it was checked.
// Names, words and numbers only. An act's inputs are a sentence about what was given, never a value.

export type Verdict = "ok" | "fail" | "undone" | "back";
/** An agent or a person. was is the earlier name when an agent was renamed. */
export interface Who {
  id: string;
  name: string;
  was?: string | undefined;
  /** Nothing opens behind this name (a person, or an agent nobody named) */
  noPage?: boolean | undefined;
  /** A person has a mark with their letters, Vyre itself has no face; without this it is an agent */
  kind?: "person" | "vyre" | undefined;
}
/** How a task stands. */
export type TaskState = "done" | "failed" | "stopped" | "paused" | "waiting" | "going";
/** How many calls went which way. Only given where that is known. */
export interface Tally {
  worked: number;
  failed: number;
  undone: number;
}
/** One call. act, when present, is the key of an ActRec that opens to seven fields. */
export interface CallRow {
  t: "call";
  what: string;
  result: string;
  app: string;
  /** Left out when nobody knows whether it worked */
  verdict?: Verdict | undefined;
  /** The time in words, or `at`, the moment itself */
  time?: string | undefined;
  at?: number | undefined;
  act?: string | undefined;
}
/** Reads are never entries: one quiet line that opens to the list */
export interface ReadsRow {
  t: "reads";
  id: string;
  line: string;
  app: string;
  time: string;
  items: string[];
}
export interface ChangeRow {
  t: "change";
  /** The skill or connector the line was added to */
  item: string;
  text: string;
  held: string;
}
export type Row = CallRow | ReadsRow | ChangeRow;
export interface Step {
  /** Empty for a task shown as one plain list */
  title: string;
  who: Who | null;
  rows: Row[];
  /** How many steps the rows stand for, when a row can stand for several */
  count?: number | undefined;
}
export interface ActRec {
  intent: string;
  inputs: string;
  authorization: string;
  results: string;
  verification: { kind: "checked" | "confirmed" | "contradicted" | "unverified"; text: string };
  cost: string;
  /** The line of a skill that was applied, or empty for none */
  applied: string;
  gaveRise: { item: string; text: string } | null;
  seen: string;
}
export interface TaskView {
  id: string;
  title: string;
  who: Who;
  /** The day in words, or `at`, the moment it started */
  when?: string | undefined;
  at?: number | undefined;
  /** True when the task ran after an agent was renamed */
  after?: boolean | undefined;
  goal: { id: string; name: string } | null;
  heading: string;
  outcome: string;
  tally?: Tally | undefined;
  /** Longer than was read: the first steps are shown */
  cut?: boolean | undefined;
  /** For a task drawn as a short list: how many of its calls are shown */
  shown?: number | undefined;
  past: { at: string; lessons: [text: string, held: string][] } | null;
  steps: Step[];
  acts: Record<string, ActRec>;
  later: [day: string, text: string][];
  last: string;
}
export interface TaskRow {
  id: string;
  title: string;
  who: Who;
  goal: string;
  /** The calls of the task, or how it stands: whichever is known */
  tally?: Tally | undefined;
  state?: TaskState | undefined;
  /** The moment it started, or the three words made from it */
  at?: number | undefined;
  when?: string | undefined;
  day?: string | undefined;
  today?: boolean | undefined;
  after?: boolean | undefined;
}
export interface Check {
  id: string;
  line: string;
  rows: [label: string, text: string][];
}
export interface LedgerPage {
  tasks: TaskRow[];
  checks: Check[];
  changes: Change[];
  /** Set when there may be more tasks than these: how many were read */
  most?: number | undefined;
}
export type ChangeState = "held" | "testing" | "retired";
/** A line added to a skill or connector, shown in Activity; it opens that item's versions */
export interface Change {
  id: string;
  item: string;
  itemName: string;
  who: Who;
  text: string;
  when: string;
  state: ChangeState;
}
export interface FoundEntry {
  task: string;
  day: string;
  what: string;
  result: string;
  app: string;
  verdict: Verdict;
}
export interface Found {
  name: string;
  entries: FoundEntry[];
  take: string[];
}

type Start = { start?: string[] | undefined };
export type Queries = {
  "ledger.page": { in: Start; out: LedgerPage };
  "ledger.task": { in: Start & { id: string }; out: TaskView | null };
  "ledger.find": { in: { q: string }; out: Found | null };
};
export type Actions = {
  "ledger.change": { in: { id: string; do: "restore" | "retire" }; out: { ok: boolean; msg?: string | undefined } };
};
