// Steps-core module (lane L6). The host loads these handlers once the manifest status is live (ARCH 12.4).
// `runStep` is what the Run executor calls for each step of an Automation or Journey; `evalExpr` and `render` are the expression language the editor checks against.
import { handlers } from "./handlers/index.ts";
import { runStep } from "./handlers/control.ts";
import { aiStep } from "./handlers/ai-step.ts";
import { runInSandbox, setCodeHost } from "./code-sandbox.ts";
import type { StepCall, StepNode } from "./handlers/control.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import { ERROR_CODE_SET, VyreErr } from "../../packages/contracts/src/errors.ts";
import type { ErrorCode } from "../../packages/contracts/src/types.ts";

export { handlers };
export { runStep, scopeOf } from "./handlers/control.ts";
export type { StepCall, StepEnv, StepNode, StepResult, WaitSpec } from "./handlers/control.ts";
export { SHEET_STEPS, labelOf } from "./handlers/sheets.ts";
export { codeAvailability, setCodeHost } from "./code-sandbox.ts";
export type { CodeHost } from "./code-sandbox.ts";

/** The host hands the sandbox its folder at boot (null at shutdown). */
export const hostSeams = { setCodeHost };
export { durationMs, evalExpr, momentMs, render, renderText, truthy } from "./projections.ts";

/**
 * The executor's way to run one step (P-L6_24): the host calls this as the Run's own principal, so the capability a step stands for is authorized as the person or service the Run acts as.
 * The Run, the step and what the engine hands it arrive as JSON; the answer is what `runStep` answers (an output, where to go next, or a wait).
 */
/**
 * A step names its own failures (stepError: a catalogue code and words for a person). The host masks anything a handler throws that is not a shaped error, so a step's words would reach the
 * Run as "something went wrong". A failure that carries a catalogue code is made a shaped error here, and the step's error rule (retry, route, substitute) sees the code it was written for.
 */
export function surface(e: unknown, traceId: string): unknown {
  const shaped = (e as { error?: { code?: unknown; message?: unknown; retryable?: unknown; next?: unknown } } | null)
    ?.error;
  if (
    e instanceof VyreErr ||
    Array.isArray(shaped?.next) ||
    !shaped ||
    typeof shaped.code !== "string" ||
    !ERROR_CODE_SET.has(shaped.code) ||
    typeof shaped.message !== "string" ||
    shaped.message === ""
  )
    return e;
  return new VyreErr({
    code: shaped.code as ErrorCode,
    message: shaped.message.slice(0, 400),
    retryable: shaped.retryable === true,
    traceId,
    next: [
      {
        kind: shaped.retryable === true ? "retry" : "report",
        label: shaped.retryable === true ? "Try again" : "Report a problem",
      },
    ],
  });
}

// what a failed step had been given. An error loses its extra fields on the way out, so the run asks for this right after
const failedGiven = new Map<string, unknown>();

export const hostCalls = {
  "steps-core.take_given": (_ctx: Ctx, i: { runId: string; nodeId: string }) => {
    const key = i.runId + " " + i.nodeId;
    const given = failedGiven.get(key);
    failedGiven.delete(key);
    return Promise.resolve({ given });
  },
  "steps-core.run_step": async (
    ctx: Ctx,
    i: {
      node: StepNode;
      call: StepCall;
      run: {
        id: string;
        label?: string;
        automation?: string;
        trigger?: string;
        defHash?: string;
        byPerson?: boolean;
        wroteOnly?: boolean;
        unkept?: boolean;
        strict?: boolean;
        depth?: number;
        chosenBy?: { agentId?: string; person?: string; threadId?: string; reads?: { type: string; id: string | null; person: string }[] };
        wrote?: { agentId?: string; person?: string; threadId?: string; reads?: { type: string; id: string | null; person: string }[] };
        typedBy?: string;
        word?: { person: string; root: string; look?: true };
        read?: { type: string; id: string | null; person: string }[];
        ai?: { keyId?: string; backupKeyId?: string };
      };
    },
  ) => {
    // what the step was given with its blanks filled in: the Run's history keeps this, also when the step then fails
    let given: unknown;
    try {
      const r = await runStep(
        {
          ctx,
          given: (input) => void (given = input),
          run: i.run,
          ai: (node, input, call) => aiStep({ ctx, run: i.run }, node, input, call),
          code: async (_node, input) => ({ output: await runInSandbox(input.source, input.input, input.hosts) }),
        },
        i.node,
        i.call,
      );
      return given === undefined ? r : { ...r, given };
    } catch (e) {
      if (given !== undefined) failedGiven.set(i.run.id + " " + i.node.id, given);
      throw surface(e, ctx.trace.traceId);
    }
  },
};
