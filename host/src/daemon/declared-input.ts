// What of a call the capability itself declares. The validators let a field through that the schema does not name, the handler never reads it, and a gate condition shared by several capabilities may: it
// would then judge a call that is not the one being made. The front door takes them off (host/src/invoke.ts), and the Gate asks its conditions about both all the same (host/src/daemon/gate-hook.ts).
import { deref } from "../../../packages/contracts/src/jsonschema.ts";
import type { Defs } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";
import { inTestRunner } from "../test-mode.ts";

/** Fields every call may carry whatever its schema says: no condition reads them, so they are no reason to ask twice. */
const ENVELOPE: ReadonlySet<string> = new Set(["idempotencyKey"]);

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The shapes a value may have here: the schema itself, or each way of an anyOf. */
function ways(schema: JsonSchema, defs: Defs): JsonSchema[] {
  const s = deref(schema, defs);
  return s.anyOf ? s.anyOf.flatMap((x) => ways(x, defs)) : [s];
}

/** An object the schema says nothing about (a record's values, a free payload) is kept whole. */
const free = (s: JsonSchema): boolean =>
  s.properties === undefined && s.additionalProperties === undefined && s.items === undefined && (s.type === undefined || s.type === "object");

function keep(value: unknown, shapes: JsonSchema[], defs: Defs, lost: string[], at = ""): unknown {
  if (Array.isArray(value)) {
    const items = shapes.flatMap((s) => (s.items ? ways(s.items, defs) : []));
    return items.length === 0 ? value : value.map((v) => keep(v, items, defs, lost, `${at}[]`));
  }
  if (!isObj(value) || shapes.some(free)) return value;
  const out: [string, unknown][] = [];
  for (const [k, v] of Object.entries(value)) {
    const under: JsonSchema[] = [];
    let open = false;
    for (const s of shapes) {
      const named = s.properties !== undefined && Object.hasOwn(s.properties, k) ? s.properties[k] : undefined;
      if (named) under.push(...ways(named, defs));
      else if (s.additionalProperties === true) open = true;
      else if (typeof s.additionalProperties === "object") under.push(...ways(s.additionalProperties, defs));
    }
    if (open) out.push([k, v]);
    else if (under.length > 0) out.push([k, keep(v, under, defs, lost, at === "" ? k : `${at}.${k}`)]);
    else lost.push(at === "" ? k : `${at}.${k}`);
  }
  return Object.fromEntries(out);
}

function split(input: Record<string, unknown>, schema: JsonSchema, defs: Defs): { kept: Record<string, unknown>; lost: string[] } {
  const plain = Object.fromEntries(Object.entries(input).filter(([k]) => !ENVELOPE.has(k)));
  const lost: string[] = [];
  return { kept: keep(plain, ways(schema, defs), defs, lost) as Record<string, unknown>, lost: [...new Set(lost)] };
}

/** The call with only the fields its schema names, at every depth, or null when it carries nothing else. Throws when the schema points at a shape that is not there. */
export function declaredOnly(input: unknown, schema: JsonSchema, defs?: Defs): Record<string, unknown> | null {
  if (!isObj(input)) return null;
  const { kept, lost } = split(input, schema, defs);
  return lost.length > 0 ? kept : null;
}

/** The call as its action may see it: what the schema does not name is gone and told to `lost` by name, the fields every call may carry stay. The same object when nothing had to go. */
export function withoutUndeclared(input: unknown, schema: JsonSchema, defs?: Defs, lost?: (fields: string[]) => void): unknown {
  if (!isObj(input)) return input;
  const r = split(input, schema, defs);
  if (r.lost.length === 0) return input;
  lost?.(r.lost);
  for (const k of ENVELOPE) if (Object.hasOwn(input, k)) r.kept[k] = input[k];
  return r.kept;
}

/**
 * What happens to a detail no action declares. In the running product it is written down once by name, never with its value. In a test it is a fault, so a detail that matters and that nobody declared
 * is found there and not lost: the call fails and says which. A test that sends one on purpose, as somebody who means harm would, sets VYRE_TEST_UNDECLARED=allow before it starts the server.
 */
export function onUndeclared(
  warn: (fields: { cap: string; fields: string[] }) => void,
  fault: boolean = inTestRunner() && process.env["VYRE_TEST_UNDECLARED"] !== "allow",
): (cap: string, fields: string[]) => void {
  const said = new Set<string>();
  return (cap, fields) => {
    if (fault) {
      const line = `${cap} was sent details it does not declare: ${fields.join(", ")}`;
      process.stderr.write(`UNDECLARED ${line}\n`); // whoever made the call may catch the error
      throw new Error(line);
    }
    // the caller chooses the names, so each is cut short and the list has an end
    const names = fields.slice(0, 20).map((f) => f.slice(0, 80));
    const key = `${cap} ${names.join()}`;
    if (said.has(key) || said.size >= 1000) return;
    said.add(key);
    warn({ cap, fields: names });
  };
}
