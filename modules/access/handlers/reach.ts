// access.reach: for the caller, what level they hold on each of a list of things, in one call (owner, 4 Nov: never send anyone to a place they cannot open). The shell asks it for every link on
// screen at once, so a link renders as a live link, a peek or plain text before anyone presses it. It is the same decision authorize makes for the thing's own page, and a thing that does not exist
// is told apart from one the caller cannot see by nothing: both answer "none".
import { authorize } from "../../../kernel/src/authorize/index.ts";
import type { Level } from "../../../kernel/src/authorize/index.ts";
import { decisionSnapshot, storeOf } from "../projections.ts";
import type { AccessCtx, ResourceRef } from "../projections.ts";
import { toReq } from "./check.ts";
import { personOf } from "./request.ts";
import type { AskCtx } from "./request.ts";

const LADDER: readonly Level[] = ["manage", "edit", "use", "view"];
export const REACH_MAX = 200;

const strOf = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

/** Closed to only the people added, itself or anything it lies in. A row keeps its natural parent after it is closed, so the walk goes up the whole way. */
function closed(store: ReturnType<typeof storeOf>, id: string): boolean {
  const seen = new Set<string>();
  for (let r = store.resources.get(id); r && !seen.has(r.id); r = r.parentId === null ? undefined : store.resources.get(r.parentId)) {
    seen.add(r.id);
    if (r.row?.["audience"] === "added" || r.row?.["audience"] === "me") return true;
  }
  return false;
}

export async function reachBatch(ctx: AskCtx & AccessCtx, input: { items: ResourceRef[] }) {
  const store = storeOf(ctx);
  const me = personOf(ctx);
  const items = (input.items ?? []).slice(0, REACH_MAX);
  return {
    items: items.map((it) => {
      const known = store.resources.get(it.id);
      // a registered thing of another type is not this thing; one the store has not registered is judged by the same rules as any other (a role that reaches every file reaches it)
      if (known !== undefined && known.type !== it.type) return { type: it.type, id: it.id, level: "none" as const };
      for (const level of LADDER) {
        const d = authorize(
          decisionSnapshot(store),
          toReq(ctx, {
            principal: { kind: "person", id: me },
            action: { level },
            resource: { type: it.type, id: it.id },
          }),
        );
        if (d.effect === "allow") {
          const title = strOf(known?.row?.["name"]) ?? strOf(known?.row?.["title"]);
          // told only to someone who can open it, so a screen never says "everyone" about something closed
          const limited = closed(store, it.id);
          return { type: it.type, id: it.id, level, ...(title !== undefined ? { title } : {}), ...(limited ? { limited } : {}) };
        }
      }
      return { type: it.type, id: it.id, level: "none" as const };
    }),
  };
}
