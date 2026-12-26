// Nobody is asked for an agent that can not be made because its name is taken: the agent that asks hears it at once and picks another name.
import { raise } from "../projections.ts";
import type { GateCtx } from "../projections.ts";

const MAKES_AGENT = new Set(["agents.create", "projects.teammates.create"]);
export const TAKEN = "An agent with that name already exists, so nobody was asked. Use that agent, or choose another name.";

/** Whether making an agent failed for its name: the next press fails the same way. */
export const nameTaken = (cap: string, code: string): boolean => MAKES_AGENT.has(cap) && code === "validation.duplicate";

const keyOf = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Looks only at the agents the person who is asked can see. A name taken by an agent hidden from them is not told here: it shows when the agent is made, and the question closes then.
 */
export async function refuseTakenName(ctx: GateCtx, cap: string, input: unknown, person: string): Promise<void> {
  const name = (input as { name?: unknown } | null)?.name;
  const read = ctx.readAs;
  if (!MAKES_AGENT.has(cap) || typeof name !== "string" || !read) return;
  let cursor: string | undefined;
  do {
    const page = await read({ principal: { kind: "person", id: person } }, "agents.list", { teammates: "include", ...(cursor ? { cursor } : {}) }).then(
      (r) => r as { agents?: { name?: string }[]; next?: string },
      () => null, // a look that fails asks as before: making the agent checks the name again
    );
    if (page?.agents?.some((a) => typeof a.name === "string" && keyOf(a.name) === keyOf(name)))
      raise(ctx, "validation.duplicate", TAKEN, { name });
    cursor = page?.next;
  } while (cursor !== undefined);
}
