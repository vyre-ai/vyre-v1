// What each chat's last message ran on (thread, person, agent), kept in memory so a warm hint can open the same engine again (engine.warm). Nothing kept means no hint: a chat that
// was never answered starts when its first message arrives. One-shot and tool-less calls are not a chat's engine and are not kept.
import type { OpenerSpec } from "./opener.ts";

const KEEP = 200;

export function createLastRan(): { keep(spec: OpenerSpec): void; again(hint: OpenerSpec): OpenerSpec | null } {
  const last = new Map<string, OpenerSpec>();
  const at = (s: OpenerSpec): string => JSON.stringify([s.threadId, s.asker, s.agent.id]);
  return {
    keep(spec) {
      if (spec.lean === true || spec.onDevice === true || spec.tools === "none") return;
      const k = at(spec);
      last.delete(k);
      last.set(k, spec);
      const oldest = last.keys().next().value;
      if (last.size > KEEP && oldest !== undefined) last.delete(oldest);
    },
    again(hint) {
      const was = last.get(at(hint));
      // the account is the one resolved now: if the chat moved to another, what ran before says nothing about the next message
      if (!was?.account || !hint.account || was.account.ref !== hint.account.ref || was.account.driver !== hint.account.driver) return null;
      return { ...was, account: hint.account, ...(hint.turnId ? { turnId: hint.turnId } : {}), ...(hint.traceId ? { traceId: hint.traceId } : {}) };
    },
  };
}
