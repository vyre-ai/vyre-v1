// When the same Vyre action fails twice in one turn and the fault is ours, one entry is filed for the admins (ticket 739).
// It carries the action id, the error code and a trace id, never the input, the answer or any words of the chat.

import type { CtxSeed } from "../../../host/src/invoke.ts";
import type { CapName } from "../../../packages/contracts/src/types.ts";
import type { CallDeps } from "./call.ts";
import type { ToolCtx } from "./types.ts";
import { turnStartOf } from "./turn-start.ts";

const TRACE = /^[0-9a-f]{32}$/;
const KEPT = 500;

export type FaultNote = (ctx: ToolCtx, cap: string, error: { code: string; traceId?: string }) => Promise<void>;

export function createFaultReport(invoke: CallDeps["invoke"]): FaultNote {
  const failures = new Map<string, number>();
  return async (ctx, cap, error) => {
    if (!error.code.startsWith("internal.")) return; // a refusal, a wrong input or a limit is not our fault
    // a CLI engine's call has no turn id: the engine noted when the turn began
    const turn = ctx.turnId ?? turnStartOf(ctx.thread.threadId, ctx.agentId);
    if (turn === undefined) return;
    const key = `${ctx.thread.threadId}|${ctx.agentId}|${turn}|${cap}`;
    const n = (failures.get(key) ?? 0) + 1;
    failures.set(key, n);
    if (failures.size > KEPT) failures.delete(failures.keys().next().value as string);
    if (n !== 2) return;
    // as the server itself: reports.fault takes no entry from a person or an agent
    const seed: CtxSeed = { space: ctx.space, principal: { kind: "service", id: "svc_host" }, trace: ctx.trace, origin: "engine", preAuth: true };
    const trace = error.traceId !== undefined && TRACE.test(error.traceId) ? { traceId: error.traceId } : {};
    try {
      await invoke("reports.fault" as CapName, { action: cap, code: error.code, ...trace }, seed);
    } catch {
      // the model already has the error of its own call: a report that cannot be filed changes nothing for it
      return;
    }
  };
}
