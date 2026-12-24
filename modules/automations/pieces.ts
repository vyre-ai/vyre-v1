// What a step works out while it runs, cut into the pieces somebody typed. An agent's piece stays the agent's when a person changes the text around it, and what an agent's step answers stays the
// agent's wherever a later step reads it (authors.ts).
import { bodiesOf, readsOfExpr, textsIn } from "../../lib/flow-reads.ts";
import type { Read } from "../../lib/flow-reads.ts";
import type { Definition, Node } from "./projections.ts";

export interface Piece {
  /** without white space: a space more or less is the same piece */
  text: string;
  /** exactly one name, such as trigger.record.email: anybody would type it the same way */
  plain: boolean;
}

const tight = (s: string): string => s.replace(/\s+/g, "");
const templates = ({ title: _title, ...rest }: Node): string[] => textsIn(rest);

/** Every expression of a step. A loop's list is worked out also without the braces. */
function expressionsIn(n: Node): string[] {
  const items = n.key === "loop" ? n.input["items"] : undefined;
  return [...templates(n).flatMap(bodiesOf), ...(typeof items === "string" && !items.includes("{{") ? [items] : [])];
}

/** The names a step reads while it runs. */
export const readsIn = (n: Node): Read[] => expressionsIn(n).flatMap(readsOfExpr);

/** A person can read what is typed into a step, but not what it works out while it runs. */
export const worksOut = (n: Node): boolean => n.key === "loop" || templates(n).length > 0;

const isPlain = (expression: string): boolean => {
  const reads = readsOfExpr(expression);
  return reads.length === 1 && reads[0]!.text === expression.trim();
};

export function piecesOf(n: Node): Piece[] {
  const source = n.key === "code" ? n.input["source"] : undefined;
  return [
    ...expressionsIn(n).map((e) => ({ text: tight(e), plain: isPlain(e) })),
    ...(typeof source === "string" ? [{ text: `code:${tight(source)}`, plain: false }] : []),
  ];
}

function leavesOf(v: unknown, at: string, out: Set<string>): Set<string> {
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) leavesOf(x, `${at}/${k}`, out);
  else if (v !== undefined) out.add(`${at}=${JSON.stringify(v)}`);
  return out;
}
/** One is the other with some of it changed: something it is given still stands where it stood. */
export function madeFrom(a: Node, b: Node): boolean {
  if (a.id !== b.id || a.key !== b.key) return false;
  const given = ({ input, onError, ai }: Node): Set<string> => leavesOf({ input, onError, ai }, "", new Set());
  const was = given(b);
  return [...given(a)].some((x) => was.has(x));
}

/** Names that can hold what any step answered. */
const HOLD_ANY = new Set(["vars", "item", "index", "journey"]);

/**
 * The steps that take something from a step `source` names, also by way of other steps, each with what `source` said of it. A name that is worked out (steps['a' + 'b']) can reach every step.
 */
export function fedBy<T>(def: Definition, source: (n: Node) => T | undefined): Map<string, T> {
  const from = new Map<string, T>();
  for (const n of def.nodes) {
    const s = source(n);
    if (s !== undefined) from.set(n.id, s);
  }
  const fed = new Map<string, T>();
  const [any] = from.values();
  if (any === undefined) return fed;
  const reads = def.nodes.map((n) => [n.id, readsIn(n)] as const);
  const reached = (r: Read): T | undefined => {
    if (HOLD_ANY.has(r.root)) return any;
    if (r.root !== "steps") return undefined;
    const id = r.segs[0];
    return id === undefined ? any : (from.get(id) ?? fed.get(id));
  };
  for (let size = -1; size !== fed.size; ) {
    size = fed.size;
    for (const [id, names] of reads) {
      if (fed.has(id)) continue;
      const hit = names.map(reached).find((x) => x !== undefined);
      if (hit !== undefined) fed.set(id, hit);
    }
  }
  return fed;
}
