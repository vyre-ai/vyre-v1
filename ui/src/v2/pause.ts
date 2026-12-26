// Pause and Carry on of a project or a goal: what the page may offer and the one line a paused page says. The project chat and the goal page use this and no second kind.
import { allowsList } from "../../../lib/goal-allows.ts";
import { deviceZone, whenText } from "../../../lib/zones.ts";

export interface PauseState {
  /** may this person press Pause and Carry on */
  may: boolean;
  /** running now, so it can be paused */
  live: boolean;
  paused: boolean;
  /** written down but not started: nothing runs until somebody presses Start */
  draft: boolean;
  /** a draft: what Start lets it do without asking, in words */
  allows?: string[];
  /** its date passed before it was done: it waits for a new date, or to be closed */
  missed?: boolean;
  /** who pressed Pause; empty when the budget paused it */
  by: string;
  at: number;
  /** the budget is used up, so Carry on is refused until it is raised */
  budget: boolean;
  /** this person may raise the budget and more money lets it go on (a goal that used up its turns needs turns, not money) */
  raise: boolean;
}

const LIVE = new Set(["planning", "active", "waiting", "stuck"]);

export function pauseOf(goal: unknown): PauseState {
  const g = (goal && typeof goal === "object" ? goal : {}) as Record<string, unknown>;
  const str = (x: unknown): string => (typeof x === "string" ? x : "");
  const b = (g["budget"] && typeof g["budget"] === "object" ? g["budget"] : {}) as Record<string, unknown>;
  const may = g["mayControl"] === true;
  const budget = str(g["statusReason"]).startsWith("The budget is used");
  const turnsLeft = typeof b["turns"] !== "number" || typeof g["turns"] !== "number" || g["turns"] < b["turns"];
  return {
    may,
    live: LIVE.has(str(g["status"])),
    paused: g["status"] === "paused",
    draft: g["status"] === "draft",
    ...(g["status"] === "draft" && Array.isArray(g["permissions"]) ? { allows: allowsList(g["permissions"]) } : {}),
    ...(g["status"] === "missed" ? { missed: true } : {}),
    by: str(g["pausedBy"]),
    at: typeof g["pausedAt"] === "number" ? g["pausedAt"] : 0,
    budget,
    raise: may && budget && typeof b["spendMicros"] === "number" && turnsLeft,
  };
}

/** "Paused by Sam since 2:05 PM. Nothing new starts until it carries on." */
export function pauseLine(p: PauseState, nameOf: (id: string) => string, me: string, now: number): string {
  const zone = deviceZone();
  const since = p.at ? ` since ${whenText(p.at, now, { space: zone, viewer: zone }).replace(/^(Yesterday|Tomorrow)/, (d) => d.toLowerCase())}` : "";
  if (p.budget) return `Paused${since}: the budget is used up. Raise it to carry on.`;
  const name = !p.by ? "" : p.by === me ? "you" : nameOf(p.by);
  return `Paused${name ? ` by ${name === "You" ? "you" : name}` : ""}${since}. Nothing new starts until it carries on.`;
}
