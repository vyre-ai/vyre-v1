// What was saved about an agent leaves the device when a fresh list of agents no longer names it: a page that can no longer be opened is never asked for again, so no refusal would clear it.
import type { KeptRead } from "./kept.ts";

const ABOUT_ONE: ReadonlySet<string> = new Set(["agents.get", "agents.instruction.list", "gate.agent_lines.get", "skills.list"]);

/** Delete what was saved about every agent the whole list does not name. Only a list that was neither narrowed nor cut off says who is gone. True when something went. */
export function dropGoneAgents(reads: Record<string, KeptRead>, cap: string, input: Record<string, unknown>, data: unknown): boolean {
  if (cap !== "agents.list" || Object.keys(input).some((k) => k !== "limit")) return false;
  const list = (data as { agents?: unknown } | null)?.agents;
  // a list cut off at its limit does not say who is past it
  if (!Array.isArray(list) || (typeof input["limit"] === "number" && list.length >= input["limit"])) return false;
  const here = new Set(list.map((a) => (a as { agentId?: unknown }).agentId));
  let went = false;
  for (const [key, r] of Object.entries(reads)) {
    const about = r.input["agentId"];
    if (ABOUT_ONE.has(r.cap) && typeof about === "string" && !here.has(about)) {
      delete reads[key];
      went = true;
    }
  }
  return went;
}
