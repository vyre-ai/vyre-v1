// Who a task is for, when the caller names a person instead of giving their id. people_status tells an agent "ben-4f32" and never an id, so a task takes that name for the person before it asks what they may open.
import { personMeant } from "../../../lib/person-handle.ts";
import { raise } from "../projections.ts";
import type { Assignee, TasksCtx } from "../projections.ts";

/** Every active person the caller may know of. */
async function people(ctx: TasksCtx): Promise<{ id: string; name: string }[]> {
  const all: { id: string; name: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = (await ctx.call!("access.principals.list", { kind: "person", status: "active", limit: 500, ...(cursor === undefined ? {} : { cursor }) })) as {
      principals: { id: string; name: string }[];
      next?: string;
    };
    all.push(...page.principals);
    cursor = page.next;
  } while (cursor !== undefined);
  return all;
}

const SLOTS = ["assigned", "reviewer", "approver", "to"] as const;
type Slots = Partial<Record<(typeof SLOTS)[number], Assignee | undefined>>;

/** The same things, each person on them by their id. A name that fits nobody, or two people, is refused: a task never lands on a guess. */
export async function allById<T extends Slots>(ctx: TasksCtx, things: readonly T[]): Promise<T[]> {
  const isName = (a: Assignee | undefined): a is Assignee => a?.kind === "person" && a.id.trim() !== "" && !a.id.startsWith("usr_");
  if (!ctx.call || !things.some((x) => SLOTS.some((s) => isName(x[s])))) return [...things];
  const known = await people(ctx);
  return things.map((x) => {
    const found: Slots = {};
    for (const slot of SLOTS) {
      const a = x[slot];
      if (!isName(a)) continue;
      const id = personMeant(a.id, known) ?? raise(ctx, "validation.precondition_failed", "That name fits nobody here, or more than one person. Look them up (people_status) and use the short name it gives.", { reason: "person_unclear", slot });
      found[slot] = { ...a, id };
    }
    return { ...x, ...found };
  });
}
export const byId = async <T extends Slots>(ctx: TasksCtx, thing: T): Promise<T> => (await allById(ctx, [thing]))[0]!;
