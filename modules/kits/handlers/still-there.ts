// A stopped install writes down the parts that stayed, so the next press does not make them twice. A part somebody has deleted since is not there any more: it is made again.
import type { KitStep } from "./install.ts";

/** What makes a named thing, and where to look for it: the capability that lists them, and the field of its answer that holds them. */
const LISTED: Record<string, { list: string; field: string }> = {
  "agents.create": { list: "agents.list", field: "agents" },
  "forms.create": { list: "forms.list", field: "forms" },
  "journeys.create": { list: "journeys.list", field: "journeys" },
  "automations.create": { list: "automations.list", field: "automations" },
};

type Call = (cap: string, input: unknown) => Promise<unknown>;

/** Every name the list holds, page by page. */
async function names(call: Call, list: string, field: string): Promise<Set<string>> {
  const out = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = (await call(list, cursor === undefined ? {} : { cursor })) as Record<string, unknown>;
    const rows = Array.isArray(page[field]) ? (page[field] as { name?: unknown }[]) : [];
    for (const r of rows) if (typeof r.name === "string") out.add(r.name.toLowerCase());
    cursor = typeof page["next"] === "string" && rows.length > 0 ? page["next"] : undefined;
  } while (cursor !== undefined);
  return out;
}

async function typeThere(call: Call, type: string): Promise<boolean> {
  try {
    await call("schema.types.get", { type });
    return true;
  } catch {
    return false;
  }
}

/** Whether what the step made can be found. A step that makes nothing to look for counts as there; a file step is run again, it makes only what is missing. */
export async function stillThere(call: Call, step: KitStep): Promise<boolean> {
  if (step.cap === "file.put") return false;
  const ops = step.input["ops"];
  if (step.cap === "schema.apply" && Array.isArray(ops)) {
    for (const op of ops as { op?: unknown; type?: unknown }[])
      if (op.op === "type.create" && typeof op.type === "string" && !(await typeThere(call, op.type))) return false;
    return true;
  }
  const where = LISTED[step.cap];
  const name = step.input["name"];
  if (!where || typeof name !== "string") return true;
  return (await names(call, where.list, where.field)).has(name.toLowerCase());
}
