// What the agent's "may not use" and "only these" switch off in a CLI engine's own tools, read as its session is asked for. The answer is part of the warm session's key, so a change starts a new one.
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";
import { rulesOf } from "../../agent/src/tools/access.ts";
import { builtinsOff } from "../../agent/src/tools/builtins.ts";

export function withToolLimits(
  open: OpenSession,
  call: (cap: string, input: unknown, asker: string) => Promise<unknown>,
): OpenSession {
  return async (spec) => {
    if (spec.tools === "none" || spec.lean === true) return open(spec);
    let off;
    try {
      const r = (await call("agents.get", { agentId: spec.agent.id }, spec.asker)) as {
        agent?: Parameters<typeof rulesOf>[0];
      };
      off = builtinsOff(rulesOf(r.agent));
    } catch {
      // a limit that cannot be read is not "no limit": the engine's own tools stay off for this session
      off = builtinsOff({ deny: ["terminal", "files", "web"] });
    }
    return open(off.length > 0 ? { ...spec, builtinsOff: off } : spec);
  };
}

/** 731: while the Space has its own internet address, a turn on the Space's server may not use the engine's own shell or web reading: they would go out from the server's address. Vyre's terminal and browser are covered. */
export function underOutsideAddress(open: OpenSession, set: (() => boolean) | undefined): OpenSession {
  if (!set) return open;
  return async (spec) => open(set() ? { ...spec, builtinsOff: [...new Set([...(spec.builtinsOff ?? []), "shell" as const, "web_fetch" as const])] } : spec);
}
