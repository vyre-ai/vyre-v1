// The person's own agent, out of agents.list (section personal): their Chief of Staff (an older server marks none: then the row of kind assistant). Null when they have no agent.
import { chiefRow } from "../../../../lib/agent-kind.ts";

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export function assistantOf(answer: unknown): { agentId: string; name: string } | null {
  const agents = rec(answer).agents;
  const row = chiefRow((Array.isArray(agents) ? agents : []).map(rec));
  return row && str(row.agentId) ? { agentId: str(row.agentId), name: str(row.name) || "Chief of Staff" } : null;
}

/** Home's greeting: the Assistant by name, and the first thing the person said about themselves (their own Memory). Undefined without both. */
export function helloOf(agents: unknown, memory: unknown): { name: string; said: string } | undefined {
  const who = assistantOf({ agents });
  const mine = rec(memory).private;
  /* the work found in their old chats is offered by itself, under this greeting */
  const said = (Array.isArray(mine) ? mine : []).map((f) => str(rec(f).text).trim()).find((t) => t && !t.startsWith("I am working on "));
  return who && said ? { name: who.name, said: said.replace(/\.+$/, "") } : undefined;
}
