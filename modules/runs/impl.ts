// Runs module (lane L6). The host loads these handlers once the manifest status is live (ARCH 12.4).
// The engine is exported for the modules that execute work as Runs (automations, journeys, steps-core, gate): they call `drive` with their plan and executor.
import { handlers } from "./handlers/index.ts";

export { handlers };
export {
  backoffMs,
  drive,
  finishRun,
  interrupted,
  markWaiting,
  parseDuration,
  recoverRuns,
  resumeRun,
  sweepWaits,
  wake,
  NO_RETRY,
} from "./handlers/engine.ts";
export type {
  DriveOptions,
  DriveResult,
  Executor,
  PlanStep,
  RetryPolicy,
  StepCall,
  StepResult,
} from "./handlers/engine.ts";
export { planUndo, ruleFor, RULES } from "./handlers/undo.ts";
export { budgetRaise } from "./budget.ts";
export * from "./handlers/alerts.ts";

// The executor (P-L6_24): a Run that was started is driven, and driven again when a wait ends.
import { get, resume, steps, stop, wake } from "./handlers/engine.ts";
import { noteFile, noteLooked, whatItRead } from "./handlers/step-records.ts";
import { stopForWithdrawn } from "./handlers/withdrawn.ts";
import { driveFromEvent, driveRun, interruptedIds, setRunsHost, SWEEP_EVERY_MS, sweep } from "./handlers/executor.ts";
import { shutToMe, sightByMe } from "./private-work.ts";
import type { SeamSetters } from "../../host/src/seams/index.ts";
export { setRunsHost };
export type { RunsHost, ResolvedRun } from "./handlers/executor.ts";
export const consumers = {
  "runs.drive": {
    on: ["automation.run_started", "run.resumed"],
    run: (ctx: Parameters<typeof driveFromEvent>[0], event: Parameters<typeof driveFromEvent>[1]) =>
      driveFromEvent(ctx, event),
  },
  /** "Pause all AI" was lifted, or a license is active again: the Runs that waited for it go on. One that may still do nothing waits again. */
  "runs.ai_resumed": {
    on: ["spend.resumed", "license.changed"],
    run: (ctx: Parameters<typeof wake>[0], event: { name: string; payload?: unknown }) =>
      wake(ctx, { type: event.name, payload: event.payload }),
  },
  "runs.task_withdrawn": {
    on: ["task.withdrawn"],
    run: (ctx: Parameters<typeof stopForWithdrawn>[0], event: { name: string; payload?: unknown }) =>
      stopForWithdrawn(ctx, event.payload),
  },
};
import { NODE_SWEEP_MS, nodeSweep } from "./handlers/node.ts";
export const periodic = {
  "runs.sweep_nodes": { everyMs: NODE_SWEEP_MS, run: (ctx: Parameters<typeof nodeSweep>[0]) => nodeSweep(ctx) },
  "runs.sweep_waits": { everyMs: SWEEP_EVERY_MS, run: (ctx: Parameters<typeof sweep>[0]) => sweep(ctx) },
};
export const hostCalls = {
  "runs.drive_run": (ctx: Parameters<typeof driveRun>[0], i: { runId: string }) => driveRun(ctx, i),
  "runs.interrupted": (ctx: Parameters<typeof interruptedIds>[0]) => interruptedIds(ctx),
  // The live seam reads a child, lists its steps, stops an unfinished lane, and resumes a parked parent.
  // Those names are also capabilities. The hook runner only dispatches host calls, and a host call runs as svc_host, which may see and manage a Run.
  "runs.get": (ctx: Parameters<typeof get>[0], i: { runId: string }) => get(ctx, i),
  "runs.steps": (ctx: Parameters<typeof steps>[0], i: { runId: string; limit?: number }) => steps(ctx, i),
  "runs.stop": (ctx: Parameters<typeof stop>[0], i: { runId: string; reason?: string }) => stop(ctx, i),
  "runs.resume": (ctx: Parameters<typeof resume>[0], i: { runId: string; reason?: string }) => resume(ctx, i),
  /** Asked as the caller, not as the server. */
  "runs.sight": (ctx: Parameters<typeof sightByMe>[0], i: Parameters<typeof sightByMe>[1]) => sightByMe(ctx, i),
  /** Before a Run opens a file (host/src/seams/run-reads.ts). */
  "runs.note_file": (ctx: Parameters<typeof noteFile>[0], i: Parameters<typeof noteFile>[1]) => noteFile(ctx, i),
  /** After a step was shown something (host/src/seams/run-looked.ts). */
  "runs.note_looked": (ctx: Parameters<typeof noteLooked>[0], i: Parameters<typeof noteLooked>[1]) => noteLooked(ctx, i),
  /** Before a step of an automation an agent had a hand in goes out (host/src/seams/runs.ts). */
  "runs.what_it_read": (ctx: Parameters<typeof whatItRead>[0], i: { runId: string }) => whatItRead(ctx, i.runId),
  "runs.shut_to_me": (ctx: Parameters<typeof shutToMe>[0], i: { runId: string }) => shutToMe(ctx, i.runId),
};
/** Where the host registers its half at boot (ruling 31). */
export const hostSeams: SeamSetters = { setRunsHost };
