// What one call writes and where. After an agent read something closed, an action that carries words to other readers asks its person first (invoke.ts);
// which actions those are is written in words-answered.ts.
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";
import type { Defs } from "../../../packages/contracts/src/jsonschema.ts";

type Loose = JsonSchema & Record<string, unknown>;
const ID_NAME = /(^id|Id|Ids)$/;
/** An id is one short token. Anything with a space, or longer, is words whatever its field is called. */
const ID_VALUE = /^[A-Za-z0-9_:.-]{1,80}$/;
/** The fields that hold the writing itself. Every other field, whatever its name, says who or where the words go (as does any one token that is an address or a link). */
const PROSE_NAME = /^(body|text|title|note|notes|message|content|description|comment|summary|subject|first)$/i;
/** Actions where no field is known to be only text: a call into a tool or a website Vyre does not know, and erasing memory, whose "subject" is whose memory goes. */
const UNKNOWN_TOOLS = new Set(["computers.chrome.api", "computers.chrome.batch", "connectors.define", "connectors.run", "engine.mcp.call", "memory.erase"]);
const PLACE_VALUE = /^[^\s]*(@|:\/\/)[^\s]*$/;
const TEXT = "\u0000text";
const BRANCHES = ["anyOf", "oneOf", "allOf"] as const;

export interface Carried {
  /** the call writes something a person could read as words */
  words: boolean;
  /** the whole call with only the writing blanked out: where the words go */
  where: string;
}

/** What a call writes and where. A string is words unless its shape allows only fixed values or it is an id; a number is words where the shape says nothing about it. */
export function carried(schema: JsonSchema | undefined, input: unknown, defs?: Defs, action = ""): Carried {
  let words = false;
  // the call again, every value in its own place, with only the writing blanked out
  const walk = (schemas: Loose[], value: unknown, name: string, deep: number): unknown => {
    if (value === null || value === undefined || typeof value === "boolean") return value;
    if (deep > 30) {
      words = true;
      return value;
    }
    // every shape this value may have: what a $ref names, and each branch
    const shapes: Loose[] = [];
    const open = (s: Loose | undefined, n: number): void => {
      if (s === undefined || n > 10) return;
      shapes.push(s);
      if (typeof s["$ref"] === "string") open((defs as Record<string, Loose> | undefined)?.[s["$ref"].replace("#/$defs/", "")], n + 1);
      for (const k of BRANCHES) for (const b of (s[k] ?? []) as Loose[]) open(b, n + 1);
    };
    for (const s of schemas) open(s, 0);
    if (typeof value === "string") {
      const fixed = shapes.some((s) => (Array.isArray(s["enum"]) && (s["enum"] as unknown[]).includes(value)) || s["const"] === value);
      if (value === "" || fixed || (ID_NAME.test(name) && ID_VALUE.test(value))) return value;
      words = true;
      return !UNKNOWN_TOOLS.has(action) && PROSE_NAME.test(name) && !PLACE_VALUE.test(value) ? TEXT : value;
    }
    if (typeof value === "number") {
      if (!shapes.some((s) => s["type"] === "integer" || s["type"] === "number")) words = true;
      return value;
    }
    if (Array.isArray(value)) {
      const items = shapes.flatMap((s) => (s["items"] ? [s["items"] as Loose] : []));
      return value.map((v) => walk(items, v, name, deep + 1));
    }
    if (typeof value !== "object") return String(value);
    const out: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1))) {
      // the door's own repeat-protection key: no action declares it and nobody reads it
      if (k === "idempotencyKey") continue;
      const declared = shapes.flatMap((s) => {
        const p = (s["properties"] as Record<string, Loose> | undefined)?.[k];
        return p ? [p] : [];
      });
      const rest = shapes.flatMap((s) => (typeof s["additionalProperties"] === "object" && s["additionalProperties"] !== null ? [s["additionalProperties"] as Loose] : []));
      // a key nobody declared is the caller's own, so it is words too
      if (declared.length === 0) words = true;
      out.push([k, walk(declared.length > 0 ? declared : rest, v, k, deep + 1)]);
    }
    return Object.fromEntries(out);
  };
  const where = JSON.stringify(walk(schema ? [schema as Loose] : [], input, "", 0)) ?? "";
  return { words, where };
}
