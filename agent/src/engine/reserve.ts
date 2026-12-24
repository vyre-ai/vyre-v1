// Money held for one model step (K9): before a step runs, the host's door reserves the most the step may cost; when the step ends the reservation is settled with what it really cost, or released when
// the model produced nothing. The loop knows tokens, not money: it hands the door's side a `Reserve` and the usage of the step. Absent: nothing is held and the turn is metered as before.
import type { DriverEvent } from "../turn-engine/types.ts";
import { mintId } from "../../../lib/ids.ts";

/** What one step may spend, known before it runs. */
export interface StepSpend {
  /** This step's own id, made when it is reserved: its cost row is recorded once under it, however often a settle is retried. */
  stepId: string;
  /** The turn the step belongs to: a session lasts across turns, and the step's row is the turn's. */
  turnId: string;
  /** The chat, person and agent this step is for. A warm session serves many of them (agent/src/pool/key.ts), so they come with the step and never from the session's opening. */
  threadId: string;
  asker: string;
  agentId: string;
  model: string;
  maxOutputTokens: number;
  /** The prompt as the loop will send it, in estimated tokens. */
  promptTokens: number;
}
/** What the provider said the step used. */
export interface StepUsage {
  /** Every input token of the step, cache reads and writes included. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export type Reservation =
  | { ok: true; settle(u: StepUsage): void | Promise<void>; release(): void | Promise<void> }
  /** `code`: the refusal's own reason; without one it is the Space's limit. */
  | { ok: false; message: string; code?: string };
export type Reserve = (s: StepSpend) => Reservation | Promise<Reservation>;

export const BUDGET_CODE = "engine.budget";

/** A step in hand: `end` settles it with its usage, or releases it when the model produced nothing. Once only; a bookkeeping failure never fails the step. */
export interface Hold {
  end(u: StepUsage): Promise<void>;
}

export async function holdStep(reserve: Reserve | undefined, spend: Omit<StepSpend, "stepId">): Promise<{ refusal: DriverEvent } | Hold> {
  if (!reserve) return { end: async () => {} };
  const r = await reserve({ ...spend, stepId: mintId("b") });
  if (!r.ok) return { refusal: { type: "error", code: r.code ?? BUDGET_CODE, message: r.message } };
  let done = false;
  return {
    async end(u: StepUsage): Promise<void> {
      if (done) return;
      done = true;
      try {
        if (u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens > 0 && u.outputTokens > 0) await r.settle(u);
        else await r.release();
      } catch {
        return; // the door expires a reservation nobody settled; the step itself has already happened
      }
    },
  };
}
