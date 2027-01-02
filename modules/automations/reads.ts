// What a Flow refers to is checked when it is saved (r40 audit, gaps 2, 3 and 4): a trigger filter may use only the keys its event carries, and every `{{ }}` must name something the Run will have.
// The audit found a record_change filter written with `field` that matched every record (the engine reads `fields`), a form filter on `recordType` that never matched (the payload says `type`), and
// `{{trigger.record.x}}` on a trigger that carried no record, each of which ran and sent an empty value. Pure: it reads the trigger and step catalogue.
// DECISION: a name under a record, a body, a header list or a step that returns free-form data is not checked past the part the catalogue names; a record's field names belong to its type, which this does not see.
import { HAPPENING_EVENTS, NEVER_STARTS, happeningOf, valueProblem } from "../../lib/happenings.ts";
import { registry } from "../../generated/registry.ts";
import {
  ROOTS,
  checkAgainst,
  nearest,
  readsOf,
  shapeOf,
  textsIn,
  triggerShapeOf,
  unknownLine,
} from "../../lib/flow-reads.ts";
import type { Read, Shape } from "../../lib/flow-reads.ts";
import type { Definition, Node } from "./projections.ts";

export interface ReadIssue {
  nodeId?: string;
  message: string;
  /** a choice still to make, not a mistake: a draft that is off may be saved with it, turning it on is refused */
  unfinished?: true;
}

const TRIGGERS = new Map(registry.triggers.map((t) => [t.key, t] as const));
const STEPS = new Map(registry.steps.map((s) => [s.key, s] as const));
const EVENTS = new Map<string, (typeof registry.events)[number]>(registry.events.map((e) => [e.name, e] as const));
const DEFS = ((registry as unknown as { $defs?: Record<string, unknown> }).$defs ?? {}) as Record<string, unknown>;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const propsOf = (schema: unknown): string[] => {
  const p = (schema as { properties?: unknown } | null)?.properties;
  return isRec(p) ? Object.keys(p) : [];
};

// ---- trigger filters ----

/** The keys a trigger's filter may use: the filter the trigger declares, else what its event carries. Not `record`: the event does not hold the record, the Run does. */
export function filterKeys(key: string): string[] | undefined {
  const def = TRIGGERS.get(key);
  if (!def) return undefined;
  if (key === "happening") return ["event", "where"];
  const src = def.source as { event?: string; events?: string[]; filter?: unknown };
  const names = src.events ?? (src.event ? [src.event] : []);
  if (names.length === 0) return undefined; // schedule, webhook, manual and button start without an event: there is nothing to filter
  const declared = propsOf(src.filter);
  if (declared.length) return declared;
  const have = new Set([...propsOf(def.payload), ...names.flatMap((n) => propsOf(EVENTS.get(n)?.payload))]);
  have.delete("record");
  return [...have];
}

/** Said to an agent after "Choose what has to happen.": a person picks from a list on the screen, an agent has to be shown the shape and the names. */
export const NEWS_SHAPE = ` Write the event inside "filter": {"key":"happening","filter":{"event":"file.created"}}. The events are: ${HAPPENING_EVENTS.join(", ")}.`;

/** "Something happens" must name the news it waits for, one that may start a routine, and look only at parts that news has. */
function newsIssues(filter: unknown): ReadIssue[] {
  if (filter !== undefined && filter !== null && !isRec(filter)) return []; // said below
  const event = isRec(filter) ? filter["event"] : undefined;
  if (typeof event !== "string" || event === "")
    return [{ message: "Choose what has to happen.", unfinished: true }];
  const h = happeningOf(filter);
  if (!h) {
    const why = Object.hasOwn(NEVER_STARTS, event) ? NEVER_STARTS[event] : undefined;
    const near = why ? undefined : nearest(event, [...HAPPENING_EVENTS]);
    return [{ message: `"${event}" can not start a routine${why ? `: ${why}` : ""}.${near ? ` Did you mean "${near}"?` : ""}` }];
  }
  const where = isRec(filter) ? filter["where"] : undefined;
  if (where === undefined || where === null) return [];
  if (!isRec(where)) return [{ message: 'The "where" of "Something happens" must be a set of key and value pairs.' }];
  const wrong = valueProblem(h.event, where);
  if (wrong) return [{ message: wrong }];
  return Object.keys(where)
    .filter((k) => !h.is.carries.includes(k))
    .map((k) => ({ message: `"${h.is.words}" does not carry "${k}". It can look at: ${h.is.carries.join(", ")}.` }));
}

/** One sentence per filter that cannot work: not an object, or a key the trigger does not have (with the nearest key that it does). */
export function filterIssues(def: Definition): ReadIssue[] {
  const out: ReadIssue[] = [];
  for (const t of def.triggers) {
    if (t.key === "happening") {
      // the event written beside the filter, or in a "config", reads as no event at all: say where it goes
      const loose = t as unknown as { event?: unknown; config?: { event?: unknown } };
      const at = loose.event ?? loose.config?.event;
      if (t.filter === undefined && typeof at === "string")
        out.push({ message: `Put the event inside "filter": {"key":"happening","filter":{"event":${JSON.stringify(at)}}}.` });
      else out.push(...newsIssues(t.filter));
    }
    if (t.filter === undefined || t.filter === null) continue;
    const title = TRIGGERS.get(t.key)?.title ?? t.key;
    if (!isRec(t.filter)) {
      if (filterKeys(t.key)) out.push({ message: `The filter on "${title}" must be a set of key and value pairs.` });
      continue;
    }
    const allowed = filterKeys(t.key);
    if (!allowed) continue;
    for (const k of Object.keys(t.filter)) {
      if (allowed.includes(k)) continue;
      const near = nearest(k, allowed);
      out.push({
        message: `The filter on "${title}" uses "${k}", which this trigger does not have. ${
          near ? `Use "${near}". ` : ""
        }It can filter on: ${allowed.join(", ")}.`,
      });
    }
    if (t.key === "record_change" && t.filter["fields"] !== undefined && !Array.isArray(t.filter["fields"]))
      out.push({ message: `The "fields" filter on "${title}" must be a list of field names.` });
  }
  return out;
}

// ---- variables ----

/** The event names that start a trigger. */
const eventsOf = (key: string): string[] => {
  const src = TRIGGERS.get(key)?.source as { event?: string; events?: string[] } | undefined;
  return src?.events ?? (src?.event ? [src.event] : []);
};

/** The parts of the named news a Run is given. */
function newsShape(filter: unknown): unknown {
  const h = happeningOf(filter);
  if (!h) return undefined;
  const raw = EVENTS.get(h.event)?.payload as { $ref?: string; properties?: Record<string, unknown> } | undefined;
  const full = raw?.$ref ? (DEFS as Record<string, typeof raw>)[raw.$ref.split("/").at(-1)!] : raw;
  return { type: "object", properties: Object.fromEntries(h.is.carries.map((k) => [k, full?.properties?.[k] ?? {}])) };
}

/** What the Run's `trigger` holds across this definition's triggers: every part any of them carries, from the trigger's payload and the events that start it. */
export function triggerShape(def: Definition): Shape | undefined {
  const props: Record<string, Shape> = {};
  let any = false;
  for (const t of def.triggers) {
    const d = TRIGGERS.get(t.key);
    if (!d) continue;
    any = true;
    const shape = triggerShapeOf(
      d.payload,
      t.key === "happening" ? [newsShape(t.filter)] : eventsOf(t.key).map((n) => EVENTS.get(n)?.payload),
      DEFS,
    );
    for (const [k, v] of Object.entries(shape.props ?? {})) props[k] = props[k] ?? v;
  }
  return any ? { props } : undefined;
}

function checkRead(r: Read, def: Definition, ids: Set<string>): string | undefined {
  if (!ROOTS.includes(r.root)) {
    if (r.root === "now") return `{{${r.text}}} is not a variable. Use now() for the time.`;
    return unknownLine(r, 0, ROOTS);
  }
  if (r.root === "trigger" || r.root === "input") {
    const shape = triggerShape(def);
    if (!shape) return undefined;
    return checkAgainst(r, shape);
  }
  if (r.root === "steps") {
    const id = r.segs[0];
    if (id === undefined) return undefined;
    if (!ids.has(id)) {
      const near = nearest(id, [...ids]);
      return near
        ? `{{${r.text}}} points at a step called "${id}", which this Flow does not have. Did you mean steps.${near}.out${r.segs.length > 1 ? "..." : ""}?`
        : `{{${r.text}}} points at a step called "${id}", which this Flow does not have.`;
    }
    if (r.segs.length > 1 && r.segs[1] !== "out")
      return `{{${r.text}}} is not a variable. What a step returns is under steps.${id}.out, so use steps.${id}.out.${r.segs[1]}.`;
    if (r.segs.length > 2) {
      const key = byId(def, id)?.key;
      return checkAgainst(r, shapeOf(key ? STEPS.get(key)?.output : undefined, DEFS), 2);
    }
  }
  return undefined;
}

const byId = (def: Definition, id: string): Node | undefined => def.nodes.find((n) => n.id === id);

/** One sentence per `{{ }}` that names something the Run will not have. */
export function variableIssues(def: Definition): ReadIssue[] {
  const out: ReadIssue[] = [];
  const ids = new Set(def.nodes.map((n) => n.id));
  for (const n of def.nodes) {
    const seen = new Set<string>();
    for (const text of [...textsIn(n.input), ...textsIn(n.ai ?? {})])
      for (const r of readsOf(text)) {
        if (seen.has(r.text)) continue;
        seen.add(r.text);
        const bad = checkRead(r, def, ids);
        if (bad) out.push({ nodeId: n.id, message: bad });
      }
  }
  return out;
}

/** Everything a saved Flow refers to that is not there. */
export function readIssues(def: Definition): ReadIssue[] {
  return [...filterIssues(def), ...variableIssues(def)];
}

/** The lists a definition's steps name to read, once each. A list given by a variable is not named, so nothing may read it on behalf of a person. */
export function listsNamed(definition: Definition): string[] {
  const named = definition.nodes.flatMap((n) => {
    const type = (n.input as { type?: unknown } | undefined)?.type;
    return n.key === "records.find" && typeof type === "string" && !type.includes("{{") ? [type] : [];
  });
  return [...new Set(named)].sort();
}
