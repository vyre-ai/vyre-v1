import type { CapMap } from '../../../../generated/types.ts';
import type { RefPick } from '../../../../lib/trigger-fields.ts';
export type Alerts = import('../../../../generated/types.ts').CapMap['automations.alerts.get']['out']['alerts'];
export type { RefPick };
import type { EditField } from './step-edit.ts';
// Every read and every action of the Automations surface, as typed names. The sample provider and the live provider both answer exactly these.
import type { Board, HistRow, Loop, Step, Steps, Tick } from './types.ts';

/** One past run as the product keeps it. The surface puts it into words with its own clock. */
export interface PastRun {
  id: string;
  at: number;
  status: string;
  summary?: string;
  waitReason?: string;
  /** The agent still at work on it, when the product says it waits for an OK and nothing is asked of a person yet. */
  withAgent?: string;
}

/** One step of one run, as the step log holds it (the last try of it). */
export interface RunStep {
  step: string;
  state: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'waiting' | 'stopped';
  /** Why it stopped, in the product's words. */
  why?: string;
}
export interface RunDetail {
  status: string;
  waitReason?: string;
  withAgent?: string;
  summary?: string;
  test: boolean;
  /** The run read something this person may not see: reasons are left out. */
  closed: boolean;
  steps: RunStep[];
}
/** What one step was given and what it answered. */
export interface StepIo {
  input?: unknown;
  output?: unknown;
  hidden: number;
  truncated: boolean;
}

/** One step's fields, with the definition they are saved into and what a write must say it read. */
export interface StepForm {
  title: string;
  /** What the step is called when its author gave it no name. */
  kindWords: string;
  fields: EditField[];
  definition: Definition;
  version: number;
  rev?: number;
  /** On a step that hands work to somebody: who has it now ('' for nobody, null for a person or a group), and who the automation belongs to. */
  seat?: { value: string | null; kind: string; ownerId: string };
}
/** An agent that could be given a step's work. */
export interface SeatAgent {
  id: string;
  name: string;
  kind: string;
  runtime: string;
  ownerId: string;
}
/** What adding a step needs: the definition it goes into, and the kinds that can be added. */
export interface StepBuild {
  definition: Definition;
  version: number;
  rev?: number;
  kinds: Array<{ key: string; title: string }>;
}
export type Definition = CapMap['automations.get']['out']['automation']['definition'];

export interface Queries {
  /** Everything the board, a project and an automation page draw: the groups, the automations with their steps and last runs, the agents, and any standing trouble. */
  'run.board': { in: { state?: string[] }; out: Board };
  /** The lists one automation's steps read. */
  'run.agents': { in: Record<string, never>; out: { agents: Array<{ id: string; name: string; assistantOf?: string }> } };
  'run.reads': { in: { id: string }; out: { reads: string[] } };
  /** A kept automation's own steps and past runs, newest first. The board does not carry them. */
  'run.steps': { in: { id: string }; out: { steps: Step[]; canEdit: boolean; rev?: number; stale?: boolean; triggers?: Definition['triggers'] } };
  'run.stepForm': { in: { id: string; step: string }; out: StepForm };
  'run.build': { in: { id: string }; out: StepBuild };
  'run.seats': { in: Record<string, never>; out: { agents: SeatAgent[] } };
  /** What starts it, as saved, with the kinds that can be added. */
  'run.startForm': { in: { id: string }; out: StepBuild };
  'run.types': { in: Record<string, never>; out: { picks: RefPick[] } };
  'run.forms': { in: Record<string, never>; out: { picks: RefPick[] } };
  'run.journeys': { in: Record<string, never>; out: { picks: RefPick[] } };
  'run.webhook': { in: { id: string }; out: { url: string } };
  'run.runs': { in: { id: string }; out: { runs: PastRun[] } };
  /** How far a test run is, and what each step it reached came to (by the step's id). */
  'run.testSteps': { in: { runId: string }; out: TestRun };
  'run.one': { in: { runId: string }; out: RunDetail };
  'run.io': { in: { runId: string; step: string }; out: StepIo };
  /** Every saved version, and the names of the people who made them. */
  'run.versions': { in: { id: string }; out: { versions: Array<{ id: string; n: number; by: string; at: number; reason?: string }> } };
  'run.people': { in: Record<string, never>; out: { names: Record<string, string>; people?: Array<{ id: string; name: string }> } };
  'run.groups': { in: Record<string, never>; out: { rows: Array<{ id: string; name: string }> } };
  'run.roles': { in: Record<string, never>; out: { rows: Array<{ id: string; name: string }> } };
  'run.channels': { in: Record<string, never>; out: { rows: Array<{ id: string; name: string }> } };
  'run.alerts': { in: { id: string }; out: { alerts: Alerts; personal: boolean } };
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
  /** Run a past run again, from the start, with the steps as they are now. */
  'run.again': { in: { id: string; runId: string }; out: { runId: string } };
  /** Save a change to a step. An automation that is on keeps it as a draft; one that is off has it at once. */
  'run.saveStep': { in: { id: string; definition: Definition; expectedVersion?: number; expectedRev?: number }; out: { ok: true } };
  'run.goLive': { in: { id: string; rev?: number }; out: { ok: true } };
  'run.dropDraft': { in: { id: string }; out: { ok: true } };
  /** Carry a failed or stopped run on from the step that did not finish: what already ran is not run again. */
  'run.resume': { in: { runId: string }; out: { runId: string } };
  /** Go back to an older version: it is saved as a new one. */
  'run.restore': { in: { id: string; versionId: string }; out: { ok: true } };
  /** A new address for the web request that starts it. The old one stops working. */
  'run.setAlerts': { in: { id: string; alerts: Alerts }; out: { ok: true } };
  'run.newWebhook': { in: { id: string }; out: { url: string } };
  'run.stopRun': { in: { runId: string }; out: { ok: true } };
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
