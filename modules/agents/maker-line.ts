// A helper an agent makes is never allowed more than its maker (lead, 23 Dec 2026): what a record says it may do is cut to what every maker up the line may, each time it is read. Folders, apps and records are
// held in the access check itself (kernel/src/authorize/makers.ts); the tools, keys and spending caps live on the agent, so they are cut here.
import { agentBy } from "./projections.ts";
import type { AgentRec, Db, Limits } from "./projections.ts";

/** A tool list that lets nothing through: two lists that share nothing must not turn into "no list", which means every tool. */
const NOTHING = "nothing";

const both = (a: readonly string[], b: readonly string[]): string[] => {
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  const shared = a.filter((x) => b.includes(x));
  return shared.length > 0 ? shared : [NOTHING];
};

/** The record as it holds when the agent works: its own settings, cut to those of every maker. A maker in the Trash still counts with what it had. */
export function capped(db: Db, a: AgentRec): AgentRec {
  let config = a.config;
  const seen = new Set([a.id]);
  for (let at = a.madeBy; at !== undefined && !seen.has(at); ) {
    seen.add(at);
    const m = agentBy(db, at, true);
    // a maker whose record is gone: nothing is allowed until a person takes the helper over
    if (!m) return { ...a, config: { ...config, toolsAllowed: [NOTHING], vaultKeys: [] } };
    const limits: Limits = { ...config.limits };
    for (const [k, v] of Object.entries(m.config.limits) as [keyof Limits, number][])
      limits[k] = limits[k] === undefined ? v : Math.min(limits[k], v);
    config = {
      ...config,
      toolsAllowed: both(config.toolsAllowed, m.config.toolsAllowed),
      toolsDenied: [...new Set([...config.toolsDenied, ...m.config.toolsDenied])],
      vaultKeys: config.vaultKeys.filter((k) => m.config.vaultKeys.includes(k)),
      limits,
    };
    at = m.madeBy;
  }
  return config === a.config ? a : { ...a, config };
}

/** The agent and every maker above it, each with its own money limit. A maker in the Trash still counts. */
export function lineFor(db: Db, agentId: string): Array<{ id: string; name: string; ownerId: string; dayCostMicros?: number; monthCostMicros?: number }> {
  const out = [];
  const seen = new Set<string>();
  for (let at: string | undefined = agentId; at !== undefined && !seen.has(at); ) {
    seen.add(at);
    const a = agentBy(db, at, true);
    if (!a) break;
    const { dayCostMicros, monthCostMicros } = a.config.limits;
    out.push({ id: a.id, name: a.name, ownerId: a.ownerId, ...(dayCostMicros === undefined ? {} : { dayCostMicros }), ...(monthCostMicros === undefined ? {} : { monthCostMicros }) });
    at = a.madeBy;
  }
  return out;
}
