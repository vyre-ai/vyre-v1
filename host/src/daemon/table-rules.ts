// An agent in a chat may ask to make or change a table (schema.apply). It never does so by itself: a person presses first, whatever the change and whatever the chat is set to.
// Vyre's own steps that make tables inside a call a person or the Gate already let through (an import, a kit, a Journey, a sync) are named here; any other way to reach the call asks.
import type { CtxSeed } from "../invoke.ts";
import { fail } from "../routes/errors.ts";
import { asksForItself } from "./own-settings.ts";
import { MOST_WEIGHTY, weightyChanges } from "../../../lib/table-words.ts";

/**
 * An agent never holds the right to change tables (schema.manage is for admins and builders), so the person it works for in the chat is asked, and the call runs as them on their yes (host/src/invoke.ts).
 * That person's own right decides, before anybody is asked and again when it runs. A step of an automation asks nobody this way.
 */
export const asksForTable = (cap: string, seed: CtxSeed, depth: number): boolean =>
  cap === "schema.apply" && asksForItself(seed, depth);

type Seed = Pick<CtxSeed, "principal"> & { callerModule?: string | undefined };
type Row = Record<string, unknown>;
const rec = (v: unknown): Row => (v !== null && typeof v === "object" ? (v as Row) : {});

/** The host sets callerModule on a nested call only, and the caller cannot choose it. */
const INSIDE: ReadonlySet<string> = new Set(["import", "kits", "templates", "journeys", "connectors", "schema"]);

/** The agent's own change of a table, not a step of something already let through. */
export const agentChangesTable = (seed: Seed): boolean =>
  seed.principal.kind === "agent" && !INSIDE.has(seed.callerModule ?? "");

/** Said before a person is asked: a change that could only fail after the press (the table exists, a column is not valid, a delete nobody confirmed). */
export function tableRefusal<S extends Seed>(held: (seed: S) => boolean, call: (cap: string, input: unknown) => Promise<unknown>): (input: unknown, seed: S) => Promise<boolean> {
  return async (input, seed) => {
    if (!held(seed) || !agentChangesTable(seed)) return false;
    const i = rec(input);
    const heavy = weightyChanges(input);
    if (heavy > MOST_WEIGHTY)
      throw fail("validation.precondition_failed", String(rec((seed as { trace?: unknown }).trace)["traceId"] ?? "0".repeat(32)), {
        message: `This deletes, renames or changes who can see ${heavy} things at once, more than a person can weigh in one question. Ask for at most ${MOST_WEIGHTY} of them in one call.`,
      });
    const plan = rec(await call("schema.diff", { ops: i["ops"] }));
    const trace = String(rec((seed as { trace?: unknown }).trace)["traceId"] ?? "0".repeat(32));
    const problems = Array.isArray(plan["problems"]) ? plan["problems"].map((p) => String(rec(p)["message"])) : [];
    if (problems.length > 0) throw fail("validation.precondition_failed", trace, { message: problems.join(" ") });
    const confirmed = Array.isArray(i["confirm"]) ? i["confirm"] : [];
    const open = (Array.isArray(plan["items"]) ? plan["items"].map(rec) : []).filter((x) => x["destructive"] === true && !confirmed.includes(x["itemKey"])).map((x) => String(x["itemKey"]));
    if (open.length > 0) throw fail("validation.precondition_failed", trace, { message: `This deletes or changes what is there. Name it in confirm, and the person is asked: ${open.join(", ")}` });
    return false;
  };
}
