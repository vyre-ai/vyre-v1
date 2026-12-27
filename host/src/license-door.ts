// The license rule as the door's hook (InvokeDeps.license). It asks the kernel's keeper whether this call may start and, when it
// may not, throws the one shaped error a screen turns into a plain sentence. Which calls a lapse stops is the kernel's rule
// (kernel/src/license/rule.ts), keyed on the caller. How many people the license covers is not the door's: it is asked where a person comes in (license-places.ts).
import type { GateResult, LicenseKeeper } from "../../kernel/src/license/keeper.ts";
import { onlyEnds } from "../../kernel/src/license/rule.ts";
import { fail } from "./routes/errors.ts";

export interface LicenseDoorCall {
  cap: string;
  effects: "read" | "write" | "outward";
  caller: string;
  /** The caller's id. The door does not give it yet (asked of the door lane); with it, a tenant's service is told from the host's own. */
  callerId?: string;
  step: boolean;
  inside?: string;
  /** What was asked, as it came: only read for whether the call ends something. */
  input?: unknown;
}

export interface LicenseDoor {
  gate(call: LicenseDoorCall, traceId: string): void;
}

export function createLicenseDoor(
  keeper: Pick<LicenseKeeper, "gate">,
): LicenseDoor {
  return {
    gate(call, traceId) {
      const r: GateResult = keeper.gate({ cap: call.cap, effects: call.effects, caller: call.caller, ...(call.callerId !== undefined ? { callerId: call.callerId } : {}), step: call.step, ...(call.inside !== undefined ? { inside: call.inside } : {}), ends: onlyEnds(call.cap, call.input) });
      if (!r.ok)
        throw fail("permission.license_required", traceId, {
          message: r.text,
          details: { cap: call.cap, license: r.state, caller: call.caller },
        });
    },
  };
}
