// Who can open a thing is asked of the server, person by person, so every way in counts: a reply, the chat of a task, a direct message, a share, a project (guard, 27 Dec).
import type { GateCtx } from "../projections.ts";
import { recordOf } from "../stands-inside.ts";
import { allPeople } from "./hold-rows.ts";

export type Seat = { kind: "group" | "role"; id: string };
export type Place = { chat: string } | { task: string } | { project: string } | { record: string } | { run: string } | { seat: Seat };

const AT_ONCE = 25;

/** A plain "not yours" or "not there". Anything else that goes wrong means nobody knows yet who can read. */
export function clearNo(e: unknown): boolean {
  // a read made as somebody else answers with the code inside `error`
  const x = e as { code?: unknown; error?: { code?: unknown } } | null;
  const code = x?.code ?? x?.error?.code;
  return typeof code === "string" && (code.startsWith("permission.") || code.endsWith("not_found"));
}

/** As readAsOne, but only a plain no is an empty answer. */
const readOrNo = async (ctx: GateCtx, person: string, cap: string, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
  try {
    const r = await ctx.readAs?.({ principal: { kind: "person", id: person } }, cap, input);
    return r !== null && typeof r === "object" ? (r as Record<string, unknown>) : {};
  } catch (e) {
    if (clearNo(e)) return {};
    throw e;
  }
};

async function readOf(ctx: GateCtx, place: Exclude<Place, { seat: Seat }>): Promise<[string, Record<string, unknown>]> {
  if ("chat" in place) return ["threads.get", { threadId: place.chat }];
  if ("task" in place) return ["tasks.get", { taskId: place.task }];
  if ("project" in place) return ["projects.get", { projectId: place.project }];
  if ("run" in place) return ["runs.get", { runId: place.run }];
  const type = (await recordOf(ctx, place.record))?.type;
  // a record that cannot be found is not a record nobody can open
  if (type === undefined) throw new Error("that record could not be looked up");
  return ["records.get", { type, recordId: place.record }];
}

/** The ids of everybody who can open any of these now, or is in one of these groups or roles. Undefined when there is nobody to ask. Throws when it cannot be told. */
export async function openersOf(ctx: GateCtx, asker: string | undefined, places: readonly Place[]): Promise<string[] | undefined> {
  if (asker === undefined || !ctx.readAs) return undefined;
  // a list of people that cannot be read is not an empty one
  const people = await allPeople(ctx, asker, readOrNo);
  if (people.length === 0) throw new Error("the people could not be listed");
  const open = new Set<string>();
  for (const place of places) {
    if ("seat" in place) {
      for (const id of people) if (ctx.inSeat?.(place.seat, id) === true) open.add(id);
      continue;
    }
    const read = await readOf(ctx, place);
    for (let i = 0; i < people.length; i += AT_ONCE) {
      await Promise.all(
        people.slice(i, i + AT_ONCE).map(async (id) => {
          if (Object.keys(await readOrNo(ctx, id, read[0], read[1])).length > 0) open.add(id);
        }),
      );
    }
  }
  return [...open];
}
