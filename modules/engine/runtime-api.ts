// The three things of runtime.ts that the model list (handlers/extra/models.ts) reaches, behind a late binding: runtime.ts registers them when it loads. models.ts importing runtime.ts closed a ring of 22 files
// (runtime, context, session, the handlers and more: 516 KB) that the server could only load in one piece, 145 to 190 ms with the loop held (host/tests/slice-graph.test.ts). Called before runtime.ts is
// loaded, they answer as a Space with no host half does: no host, no completer, no runtime.
import type { EngineCtx } from "./projections.ts";
import type { TurnEngine } from "../../agent/src/turn-engine/engine.ts";

interface RuntimeApi {
  engineHost: typeof import("./runtime.ts").engineHost;
  completerOf: typeof import("./runtime.ts").completerOf;
  ensureRuntime: (ctx: Pick<EngineCtx, "db">) => Promise<TurnEngine | null>;
}
let api: RuntimeApi | null = null;
/** runtime.ts calls this once, when it loads. */
export function bindRuntimeApi(a: RuntimeApi): void {
  api = a;
}
export const engineHost: RuntimeApi["engineHost"] = () => api?.engineHost() ?? null;
export const completerOf: RuntimeApi["completerOf"] = () => api?.completerOf() ?? (null as never);
export const ensureRuntime: RuntimeApi["ensureRuntime"] = (ctx) => api?.ensureRuntime(ctx) ?? Promise.resolve(null);
