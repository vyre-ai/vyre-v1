// What a swarm needs from the server (swarm.ts), built from the engine's host: the calls, the helper start, the lead's post and the Space's month.
import { keepWord } from "./word.ts";
import type { EngineHostSeam } from "./runtime.ts";
import type { EngineCtx } from "./projections.ts";
import type { SwarmDeps } from "./swarm.ts";

export function swarmDeps(db: EngineCtx["db"], host: Pick<EngineHostSeam, "call" | "log" | "postAs" | "dataDir" | "helperAs">, now: () => number): SwarmDeps {
  return {
    db,
    now,
    call: (cap, input, as) => host.call(cap, input, as),
    start: async (agentId, actingFor, input) => {
      if (!host.helperAs) throw new Error("this host cannot start helpers");
      return host.helperAs(agentId, actingFor, input);
    },
    post: async (agentId, post) => {
      if (!host.postAs) throw new Error("this host cannot post for an agent");
      return host.postAs(agentId, post as never);
    },
    // asked as the server itself: the same two reads the budget door makes
    monthOver: async () => {
      const at = now();
      const cap = ((await host.call("engine.spend.limit", { scope: "space", atMs: at })) as { micros: number | null }).micros;
      return cap !== null && ((await host.call("engine.spend.used", { scope: "space", atMs: at })) as { micros: number }).micros >= cap;
    },
    keep: (messageId, threadId, by) => keepWord(db, { id: messageId, threadId }, by, now()),
    ...(host.log ? { log: host.log } : {}),
  };
}
