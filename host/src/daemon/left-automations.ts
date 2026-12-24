// At every start: the automations of people who are gone get what a removal does (modules/automations/handed-on.ts). It finds what a failure left behind, and what earlier versions left:
// with the person who was gone, or with the owner changed in the automation's own row only, so it went on working with the new owner's rights and they could not open it.
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";

export interface LeftDeps {
  db: { all(sql: string, ...args: unknown[]): unknown[] };
  resource(id: string): ResourceRow | undefined;
  /** removed from the Space, or left it: not somebody who is only suspended */
  gone(person: string): boolean;
  spaceOwner(): string | null;
  call(name: string, input: unknown): Promise<unknown>;
  /** one could not be moved: the others go on, and the next pass finds it again */
  failed(id: string, e: unknown): void;
}

/** Safe to repeat: one that was moved is no longer found. `only` looks at the automations of one person who left. Answers how many it moved. */
export async function handOnLeftAutomations(d: LeftDeps, only?: string): Promise<number> {
  let moved = 0;
  // one an admin chose to keep paused when they removed its person stays as they left it
  const rows = d.db.all(
    `SELECT "id", "owner_id" FROM automations_defs WHERE "deleted_at" IS NULL AND NOT ("status" = 'paused' AND COALESCE("paused_reason", '') = 'The owner was removed')`,
  ) as { id: string; owner_id: string }[];
  for (const { id, owner_id: held } of rows) {
    const opens = d.resource(id)?.owner_id;
    const left = [...new Set([held, opens])].filter((p): p is string => typeof p === "string" && d.gone(p));
    const person = left[0];
    if (person === undefined || (only !== undefined && !left.includes(only))) continue;
    try {
      const to = d.gone(held) ? d.spaceOwner() : held;
      if (to === null || d.gone(to)) throw new Error("the Space has no owner to hand an automation to");
      const step = (at: "rest" | "row") =>
        d.call("automations.reassign_owned", { person, held, kind: "automations", action: "reassign", to, id, step: at });
      await step("rest");
      await step("row");
      // last: until this is done the next start finds it again
      for (const from of left) await d.call("access.transfer_ownership", { resource: { type: "automation", id }, from, to });
      moved++;
    } catch (e) {
      d.failed(id, e);
    }
  }
  return moved;
}
