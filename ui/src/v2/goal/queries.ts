// Every piece of data the goal surface reads and every action it takes, as typed names. sample.ts answers all of them; live.ts maps what the product can answer.
import type { Crew } from "./crew.ts";
import type { PauseState } from "../pause.ts";
// A person or an agent is a plain id; snap.names says what to call each one.

/** Who works on a goal: an agent id ("mira") or the owner's id. */
export type WhoId = string;

export type NowState = "working" | "needs" | "resting" | "idle";

/** One thread of the goal, in one line written by code (ENGINE.md, "Threads"). */
export interface Now {
  who: WhoId;
  /** the thread's name, from its first message or its Plan item */
  thread: string;
  line: string;
  step?: [number, number];
  state: NowState;
  /** how many things in this thread wait on a person */
  need?: number;
  /** it was not finished when its goal ended */
  left?: boolean;
  /** the chat a press on it opens; without one the agent opens */
  chat?: { id: string; title: string };
}

/** One objective against its target, as code writes it: the bold figure, then where it was read and what it means. */
export interface Objective {
  bold: string;
  rest: string;
  /** what is left to say where the count itself is already drawn as a picture; "" when nothing is */
  after?: string;
}

export interface FunnelStep {
  label: string;
  n: number;
  /** the tab of the app that holds the rows behind this number */
  tab: string;
}

/** The money of a goal, only real money (L59). Never shown while the total is zero. */
export interface Spend {
  total: number;
  byTool: [string, number][];
  byDay: [string, number][];
  byThread: [string, number][];
  /** the figures are estimates until the provider has billed them */
  estimated?: boolean;
}

export interface TeamRow {
  id: WhoId;
  name: string;
  what: string;
  lane: string;
  model: string;
  account: string;
}

export interface AccessRow {
  name: string;
  how: string;
  what: string;
  id: string;
}

export interface LadderRow {
  rung: string;
  example: string;
  why: string;
}

/** What the plan says before Go. */
export interface Draft {
  /** the sentence before Go, with its two editable words: "Book [10] demo calls with clinic owners by [31 January]" */
  sentence: { pre: string; mid: string; n: string; date: string };
  teamLine: string;
  team: [WhoId, string][];
  accessLine: string;
  access: [string, string][];
  budgetLine: string;
  estimate: { total: string; parts: [string, string][]; free: string } | null;
  rehearsalLine: string;
  rehearsal: string;
}

/** A number that counts down, in words: "7" "unpaid invoices left". `total` and `done` draw how far it came from its start. */
export interface Count {
  num: string;
  of: string;
  label: string;
  reached: boolean;
  total?: number;
  done?: number;
}
/** A stuck goal; `task` is the open question it asked `who`, which tasks.act answers. */
export interface Stuck {
  reason: string;
  options?: string;
  task?: string;
  who?: WhoId;
}
export interface PlanStep {
  title: string;
  who: string;
  done: string[];
}
/** The owner's own open piece of work. */
export interface Mine {
  id: string;
  title: string;
  status: string;
  due?: number;
}

export interface GoalSnap {
  id: string;
  /** the project it belongs to; none for a goal with no project */
  projectId?: string;
  /** the goal's short name; the sentence is its finish line in full */
  title: string;
  sentence: string;
  /** the number to reach and the number reached */
  n: number;
  got: number;
  unit: string;
  day: number;
  days: number;
  /** "31 January" */
  endsOn: string;
  pace: string;
  started: string;
  /** "Done on 23 December", once the goal is over: no more days are counted and nobody leads it any longer */
  ended?: string;
  /** written down but not begun: nothing runs until somebody presses Start */
  drafted?: boolean;
  /** set for a number that counts down; `n` is then 0 */
  count?: Count;
  stuck?: Stuck;
  /** a draft's steps */
  plan?: PlanStep[];
  mine?: Mine[];
  lead: WhoId;
  owner: WhoId;
  /** the owner counts this goal by hand and may set the number here */
  counted?: boolean;
  /** the budget in dollars, or null when none is set */
  budget: number | null;
  /** running or paused (pause.ts); absent in an example that cannot be paused */
  pause?: PauseState;
  /** real money spent, in dollars; 0 is never shown */
  spent: number;
  reportAt: string;
  asOf: string;
  names: Record<WhoId, string>;
  objectives: Objective[];
  funnel: FunnelStep[];
  now: Now[];
  waiting: string[];
  needs: string[];
  learned: string[];
  exact: [string, string][];
  report: { by: WhoId; when: string; text: string } | null;
  spend: Spend;
  team: TeamRow[];
  access: AccessRow[];
  limits: string[];
  /** what this goal does without asking: the permissions its owner allowed */
  allowed: string[];
  /** the permissions it asks for first; in a draft, those Start allows */
  held: string[];
  runs: [string, string][];
  runsLine: string;
  runsNote: string;
  automated: { now: number; before: number } | null;
  ladder: LadderRow[];
  draft: Draft;
}

export type PieceState = "running" | "needs" | "rests" | "done";

/** A criterion: set before the work, by whoever set it; the worker cannot change it. */
export interface Criterion {
  text: string;
  /** how it is checked, or what is still open */
  how: string;
  met: boolean;
}

/** One piece of work of the Plan. */
export interface Piece {
  id: string;
  title: string;
  /** who does it */
  agent: WhoId;
  /** the current owner: the agent or the person who took it */
  owner: WhoId;
  /** who gets it back on "Assign to ...": the agent it came from */
  back: WhoId;
  /** who set the criteria */
  by: WhoId;
  state: PieceState;
  status: string;
  stand: string;
  short?: string;
  rest?: string;
  done?: string;
  criteria: Criterion[];
}

export interface Note {
  text: string;
  /** the piece the note is about, when it is */
  piece?: string;
  /** marked out of date by code */
  stale?: string;
  /** a person already said something about it */
  said?: boolean;
}

/** A line of Decisions: a question, a decision or a fact, with who wrote it and its evidence. */
export interface BoardLine {
  id: string;
  by: WhoId;
  at: string;
  text: string;
  /** what the evidence is: a ledger record or a file; empty when none is attached */
  ev: "ledger" | "file" | "";
  evId: string;
  evidence: string;
  /** the id of a fact this one disagrees with */
  clash?: string;
  /** a line a person just wrote in this session */
  fresh?: boolean;
}

export interface Board {
  facts: BoardLine[];
  decisions: BoardLine[];
  questions: BoardLine[];
}

/** One stored moment of a goal's history. */
export interface ActivityRow {
  at: number;
  kind: string;
  /** the sentence, with its names and times filled in for the reader */
  text: string;
  /** the sentence as stored, with {who:id} and {at:ms} in it; absent when it holds neither */
  tpl?: string;
  /** who did it: "agt_x", or "agt_x>usr_y" when an agent acted for a person */
  by?: string;
  /** the task the row is about */
  ref?: string;
}

/** A goal's history with what is needed to read it. timeline.ts turns it into days. */
export interface Activity {
  /** newest first */
  rows: ActivityRow[];
  zone: string;
  lead: WhoId;
  helpers: WhoId[];
  unit: string;
  target: number;
  /** set for a number that counts down to this */
  down?: { target: number };
  tasks: Record<string, { title: string; who?: WhoId }>;
  names: Record<WhoId, string>;
  /** there are older rows to ask for */
  more: boolean;
}
export type Earlier = Pick<Activity, "rows" | "more">;

/** A project asked for its goal. Without one, `none` says what the reader may know: "yes" there is none, "ended" the ones there were are over and another may be added, "hidden" there is one they may not open, "unknown" the server does not tell them. */
export interface OfProject {
  name: string;
  goal?: string;
  none?: "yes" | "ended" | "hidden" | "unknown";
  /** with "ended": the latest goal that is over, so its page stays reachable */
  last?: { id: string; title: string };
}

export interface Queries {
  /** who is on the project, and who could be added; null where it cannot be told */
  "goal.crew": { in: { projectId: string }; out: Crew | null };
  "goal.of_project": { in: { projectId: string }; out: OfProject };
  "goal.snap": { in: { id: string }; out: GoalSnap };
  "goal.pieces": { in: { id: string }; out: Piece[] };
  "goal.notes": { in: { id: string }; out: Record<WhoId, Note[]> };
  "goal.board": { in: { id: string }; out: Board };
  "goal.activity": { in: { id: string }; out: Activity };
  /** the rows before a moment, for "Show earlier" */
  "goal.activity.earlier": { in: { id: string; before: number }; out: Earlier };
}

export interface Actions {
  /** Done, continue ("resolved") or Can't do this ("cannot") on a stuck goal's question */
  "goal.answer": { in: { id: string; task: string; key: "resolved" | "cannot"; note?: string }; out: { ok: true } };
  "goal.add": { in: { projectId: string; title: string; days: number; now: number }; out: { ok: true } };
  "goal.pause": { in: { id: string }; out: { ok: true } };
  "goal.resume": { in: { id: string }; out: { ok: true } };
  /** the person takes a piece, or hands it back to an agent */
  "goal.assign": { in: { id: string; piece: string; to: WhoId }; out: { ok: true } };
  /** a person says something to an agent about one of its notes */
  "goal.crew.add": { in: { projectId: string; principal: string }; out: { ok: true } };
  "goal.say": { in: { id: string; to: WhoId; about: string }; out: { ok: true } };
  /** the budget in dollars */
  "goal.budget": { in: { id: string; value: number }; out: { ok: true } };
  /** the number of a goal its owner counts by hand */
  "goal.number": { in: { id: string; value: number }; out: { ok: true } };
  "goal.board.add": { in: { id: string; kind: "question" | "decision" | "fact"; text: string }; out: { ok: true } };
  "goal.go": { in: { id: string; n: number; date: string }; out: { ok: true } };
  "goal.limit": { in: { id: string; index: number; text: string }; out: { ok: true } };
}
