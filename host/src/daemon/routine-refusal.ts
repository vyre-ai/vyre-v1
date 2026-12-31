// A routine that could never run, one that does not say whose clock its hour is on, or one for an agent its person may not give work to, is refused before anyone is asked to approve it. So is handing one on without the right to.
import { ZONE_PROBLEM, cronProblem, onceProblem, placeZone, tidyCron } from "../../../lib/routine-cron.ts";
import { refusalFor, rightToHand, rightToSave } from "../../../lib/routine-right.ts";
import type { RoutineBody, RoutineRight } from "../../../lib/routine-right.ts";
import { fail } from "../routes/errors.ts";
import type { CtxSeed } from "../invoke.ts";

type Seed = Pick<CtxSeed, "principal" | "actingFor"> & { now?: number; trace?: CtxSeed["trace"] };
type CallAs = (cap: string, input: unknown, person: string) => Promise<unknown>;
/** May this caller do this much with the agent? */
export type MayWithAgent = (seed: Pick<CtxSeed, "principal" | "actingFor">, agentId: string, right: RoutineRight) => boolean;
type Input = RoutineBody & { agentId?: unknown; routineId?: unknown; undo?: unknown };

const traceOf = (seed: Seed): string => seed.trace?.traceId ?? "0".repeat(32);
const inputOf = (input: unknown): Input => (input !== null && typeof input === "object" ? input : {}) as Input;

/** A schedule with no zone would run on the clock of UTC while the person means their own, so the agent is told to say it, and which zone its person set. */
async function noZone(callAs: CallAs | undefined, person: string | undefined): Promise<string> {
  let theirs: unknown;
  if (callAs && person !== undefined) {
    try {
      theirs = ((await callAs("settings.public_of", { personId: person }, person)) as { timezone?: unknown } | null)?.timezone;
    } catch {
      theirs = undefined; // the plain words below still say what is missing
    }
  }
  const theirZone = placeZone(theirs) ? ` The person you act for is in ${theirs}.` : "";
  return `Say which time zone the hour is in: pass tz, like "America/New_York", and write the hour as it reads on that clock.${theirZone}`;
}

/** The zone a saved routine already has, when this save leaves its hour as it was (pausing it, new words): nothing about the clock is being said again. */
function keptZone(i: Input, saved: RoutineBody | null): string | undefined {
  if (typeof saved?.tz !== "string" || typeof saved.cron !== "string" || typeof i.cron !== "string") return undefined;
  return tidyCron(saved.cron) === tidyCron(i.cron) ? saved.tz : undefined;
}

export function routineRefusal<S extends Seed>(
  held: (seed: S) => boolean,
  callAs?: CallAs,
  may?: MayWithAgent,
): (input: unknown, seed: S) => Promise<boolean> {
  return async (input, seed) => {
    if (!held(seed)) return false;
    const i = inputOf(input);
    const trace = traceOf(seed);
    // a watcher goes off on what it watches: a time beside it is refused like a time beside a schedule
    if (i.kind === "watch" && i.at !== undefined && seed.now !== undefined) throw fail("validation.bad_input", trace, { message: onceProblem(i.at, "", seed.now, i.enabled !== false) ?? "" });
    if (i.kind !== "watch" && seed.now !== undefined) {
      const refuse = (message: string) => fail("validation.bad_input", trace, { message });
      const zone = i.tz;
      if (zone !== undefined && !placeZone(zone)) throw refuse(ZONE_PROBLEM);
      // a one-time alarm names an instant: it has no schedule, and no clock to say
      const once = i.at !== undefined;
      const wrong = once ? onceProblem(i.at, i.cron, seed.now, i.enabled !== false) : cronProblem(i.cron, seed.now, i.enabled !== false, zone);
      if (wrong) throw refuse(wrong);
      if (!once && zone === undefined && seed.principal.kind !== "service") {
        const kept = keptZone(i, await savedBy(callAs, i, seed.actingFor));
        if (kept === undefined) throw refuse(await noZone(callAs, seed.actingFor));
        i.tz = kept; // written into the call, so the question and the save both carry the zone the routine already has
      }
    }
    if (seed.actingFor !== undefined && callAs && i.agentId !== seed.principal.id) {
      try {
        await callAs("agents.get", { agentId: i.agentId }, seed.actingFor);
      } catch (e) {
        // only "no such agent for this person" refuses here: any other failure goes on to the question, and the save checks again
        const code = (e as { error?: { code?: string }; code?: string } | null)?.error?.code ?? (e as { code?: string } | null)?.code;
        if (code === "validation.not_found") throw fail("validation.not_found", trace, { message: "That agent does not exist." });
      }
    }
    if (may && typeof i.agentId === "string" && !may(seed, i.agentId, "edit")) {
      const right = rightToSave(i, await savedBy(callAs, i, seed.actingFor));
      if (right === "edit" || !may(seed, i.agentId, right)) throw fail("permission.no_grant", trace, { message: refusalFor(right) });
    }
    return false;
  };
}

/** The person's own routine that is saved again. One that cannot be read counts as none, so the save needs the most. */
async function savedBy(callAs: CallAs | undefined, i: Input, person: string | undefined): Promise<RoutineBody | null> {
  if (!callAs || person === undefined || i.routineId === undefined) return null;
  const list = await callAs("agents.routines.list", { agentId: i.agentId }, person).catch(() => null);
  const rows = (list as { routines?: (RoutineBody & { routineId?: unknown })[] } | null)?.routines ?? [];
  return rows.find((r) => r.routineId === i.routineId) ?? null;
}

export function handOverRefusal<S extends Seed>(held: (seed: S) => boolean, may?: MayWithAgent): (input: unknown, seed: S) => boolean {
  return (input, seed) => {
    const i = inputOf(input);
    const right = rightToHand(i);
    if (held(seed) && may && typeof i.agentId === "string" && right !== "view" && !may(seed, i.agentId, right))
      throw fail("permission.no_grant", traceOf(seed), { message: refusalFor(right) });
    return false;
  };
}
