// No model is asked once a limit of the Space, the person or the agent (its own or a maker's) is used up (handlers/spend-gate.ts). Put round the opener, so every engine passes it before every answer,
// also a session that is already running.
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";
import { isPlan } from "./turn-cost.ts";

export function withAgentLimit(open: OpenSession, call: (cap: string, input: unknown) => Promise<unknown>): OpenSession {
  return async (spec) => {
    const session = await open(spec);
    const send = session.send.bind(session);
    // a one-off job has no chat: it is left out, because no capability takes a oneshot_ id
    const chat = spec.threadId.startsWith("oneshot_") ? {} : { threadId: spec.threadId };
    return Object.assign(Object.create(session) as typeof session, {
      async *send(input: Parameters<typeof send>[0]) {
        const got = (await call("engine.spend.agent_gate", { agentId: spec.agent.id, ...chat, asker: spec.asker, turnId: input.turnId, ...(isPlan(spec.account) ? { free: true } : {}) })) as { line?: string };
        if (got.line !== undefined) throw Object.assign(new Error(got.line), { code: "engine.spend_limit" });
        yield* send(input);
      },
    });
  };
}
