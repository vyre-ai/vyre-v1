// What the Automations list says about one definition without opening it: does a model decide anything, which agent keeps it, and when a schedule starts it next.
import { nextOccurrences } from "./schedule/cron.ts";
import type { Automation, Definition } from "./projections.ts";

const DAY = 24 * 60 * 60 * 1000;
/** The most start times a row carries: one a quarter hour for the day. */
const MOST = 96;

export const usesAi = (def: Definition): boolean => def.nodes.some((n) => n.key === "ai");

const agentId = (v: unknown): string | undefined => (typeof v === "string" && v.startsWith("agt_") ? v : undefined);

/** The agent who answers for it: the one its first AI step names, else the agent who made it. None when a person made an exact one. */
export function keeperOf(a: Pick<Automation, "definition" | "createdBy">): string | undefined {
  for (const n of a.definition.nodes) {
    if (n.key !== "ai") continue;
    const cfg = { ...(n.input ?? {}), ...(n.ai ?? {}) } as { agentId?: unknown; assigned?: { kind?: unknown; id?: unknown } };
    const named = agentId(cfg.agentId) ?? (cfg.assigned?.kind === "agent" ? agentId(cfg.assigned.id) : undefined);
    if (named !== undefined) return named;
  }
  return agentId(a.createdBy);
}

/** The times one cron fires after `from`, up to the end of the day after `now`. */
function within(cron: string, timezone: string, now: number): number[] {
  const out: number[] = [];
  for (let from = now; out.length < MOST; ) {
    const found = nextOccurrences(cron, timezone, from, 20);
    if ("error" in found) break;
    const soon = found.times.filter((x) => x <= now + DAY);
    out.push(...soon);
    if (soon.length < 20) break;
    from = soon[soon.length - 1]!;
  }
  return out;
}

/** The times its schedules start it in the 24 hours after `now`, soonest first. */
export function nextTimes(def: Definition, now: number): number[] {
  const times = def.triggers.flatMap((t) => {
    if (t.key !== "schedule") return [];
    const { cron, timezone } = (t.config ?? {}) as { cron?: unknown; timezone?: unknown };
    return typeof cron === "string" && typeof timezone === "string" ? within(cron, timezone, now) : [];
  });
  return [...new Set(times)].sort((a, b) => a - b).slice(0, MOST);
}
