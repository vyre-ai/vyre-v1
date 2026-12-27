// Every read and every action of the Automations surface, as typed names. The sample provider and the live provider both answer exactly these.
import type { Board, HistRow, Loop, Step, Steps, Tick } from './types.ts';

/** One past run as the product keeps it. The surface puts it into words with its own clock. */
export interface PastRun {
  id: string;
  at: number;
  status: string;
  summary?: string;
  waitReason?: string;
}

export interface Queries {
  /** Everything the board, a project and an automation page draw: the groups, the automations with their steps and last runs, the agents, and any standing trouble. */
  'run.board': { in: { state?: string[] }; out: Board };
  /** The lists one automation's steps read. */
  'run.agents': { in: Record<string, never>; out: { agents: Array<{ id: string; name: string; assistantOf?: string }> } };
  'run.reads': { in: { id: string }; out: { reads: string[] } };
  /** A kept automation's own steps and past runs, newest first. The board does not carry them. */
  'run.steps': { in: { id: string }; out: { steps: Step[] } };
  'run.runs': { in: { id: string }; out: { runs: PastRun[] } };
  /** How far a test run is, and what each step it reached came to (by the step's id). */
  'run.testSteps': { in: { runId: string }; out: TestRun };
  'run.blocked': { in: { id: string }; out: { line: string; ai: boolean } | null };
}

export interface Actions {
  /** Pause or resume one automation. */
  'run.pause': { in: { id: string; paused: boolean }; out: { ok: true } };
  /** Run it now. The answer is the new line at the top of its runs. */
  'run.runNow': { in: { id: string }; out: { hist: HistRow } };
  /** Said in words: change this automation. Vyre changes it and tells the person when done. */
  'run.ask': { in: { id: string; text: string }; out: { ok: true } };
  /** Start a new automation from a sentence. */
  'run.add': { in: { text: string; loop: Loop }; out: { id: string } };
  /** Save edits to one automation: its sentence, steps, who may change it, what to do after sleep. */
  'run.save': { in: { id: string; patch: { sum?: string; steps?: Steps; who?: string; sleep?: string } }; out: { ok: true } };
  /** Make an agent's step exact. */
  'run.exact': { in: { id: string; step: number }; out: { ok: true } };
  /** Test it. Nothing is sent. The sample answers with its lines; the product starts a test run, read with run.testSteps. */
  'run.test': { in: { id: string }; out: { lines?: string[]; runId?: string } };
  /** Send a test to the address an automation calls. */
  'run.sendTest': { in: { id: string }; out: { line: string } };
  /** Retry a failed run, or an automation that stopped. */
  'run.retry': { in: { id: string }; out: { tick?: Tick; hist?: HistRow; line: string } };
  /** Run an automation on another AI account when one is full. */
  'run.switch': { in: { id: string; to: string }; out: { ok: true } };
  /** One of the three things a waiting block can do: raise a budget, stop, run now. */
  'run.rest': { in: { id: string; v: string }; out: { ok: true } };
}

export interface TestRun {
  /** Still going; over and it went through; over and it stopped. */
  state: 'running' | 'passed' | 'stopped';
  lines: Record<string, string>;
}

export type QueryName = keyof Queries;
export type ActionName = keyof Actions;
