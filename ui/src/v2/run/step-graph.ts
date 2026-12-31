// Adding, removing and moving the steps of an automation. Pure: a new definition comes back, the old one is left as it was.
// A step that splits into paths, lanes or a loop can be added after, but it is not moved or removed here: its lanes would be left hanging.
import type { Definition } from './queries.ts';

type Node = Definition['nodes'][number];

/** Kinds that need lanes of their own, so they are not offered as a new step. */
export const SPLITS: ReadonlySet<string> = new Set(['paths', 'parallel', 'loop']);

const splits = (n: Node): boolean => (n.branches?.length ?? 0) > 0;

/** Everything on a split step's paths, short of `stop`. A loop inside a path counts as one step: its body ends each turn by itself. */
function onPaths(by: Map<string, Node>, heads: string[], stop?: string): Node[] {
  const out = new Set<Node>();
  const walk = (id: string): void => {
    const n = id === stop ? undefined : by.get(id);
    if (!n || out.has(n)) return;
    out.add(n);
    for (const b of n.key === "loop" ? [] : (n.branches ?? [])) walk(b.to);
    for (const to of n.next ?? []) walk(to);
  };
  heads.forEach(walk);
  return [...out];
}

/** The first step every path comes to, when there is one. The engine's own rule. */
function meet(by: Map<string, Node>, split: Node): string | undefined {
  const [first, ...rest] = (split.branches ?? []).map((b) => new Set(onPaths(by, [b.to]).map((n) => n.id)));
  return first && rest.length ? [...first].find((id) => rest.every((s) => s.has(id))) : undefined;
}

/**
 * Below a split step means where its paths come together: the engine takes a path and does not look at the split's own next.
 * Paths that just end are led to the new step. One that stops on purpose stays stopped.
 */
function addBelowPaths(d: Definition, split: Node, step: Node): void {
  const by = new Map(d.nodes.map((n) => [n.id, n]));
  const met = meet(by, split);
  const join = met ?? split.next?.[0];
  const swap = (to: string): string => (to === join ? step.id : to);
  const inside = onPaths(by, (split.branches ?? []).map((b) => b.to), join);
  for (const n of [split, ...inside]) {
    if (n.next) n.next = n.next.map(swap);
    if (n.branches) n.branches = n.branches.map((b) => ({ ...b, to: swap(b.to) }));
  }
  if (!met) for (const n of inside) if (!n.next?.length && n.key !== "stop") n.next = [step.id];
  split.next = [step.id];
  if (join) step.next = [join];
  d.nodes.splice(Math.max(...[split, ...inside].map((n) => d.nodes.indexOf(n))) + 1, 0, step);
}

const newId = (d: Definition, key: string): string => {
  const base = key.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
  const have = new Set(d.nodes.map((n) => n.id));
  let i = d.nodes.length + 1;
  while (have.has(`${base}_${i}`)) i++;
  return `${base}_${i}`;
};

/** The last step of the main line: where "Add a step" puts the next one. */
export function lastStep(def: Definition): string | null {
  const by = new Map(def.nodes.map((n) => [n.id, n]));
  let at = by.get(def.start?.[0] ?? def.nodes[0]?.id ?? '');
  const seen = new Set<string>();
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    const next = by.get(at.next?.[0] ?? (at.key === 'loop' ? '' : (meet(by, at) ?? '')));
    if (!next) return at.id;
    at = next;
  }
  return at?.id ?? null;
}

/** A new step after `afterId`, or the first one when there is none. What came next now follows the new step. */
export function addStep(def: Definition, afterId: string | null, key: string): { def: Definition; id: string } {
  const d = structuredClone(def);
  const step: Node = { id: newId(d, key), key, input: {} };
  const prev = d.nodes.find((n) => n.id === afterId);
  if (!prev) {
    d.nodes.unshift(step);
    d.start = [step.id];
    return { def: d, id: step.id };
  }
  if (prev.key !== 'loop' && splits(prev)) {
    addBelowPaths(d, prev, step);
    return { def: d, id: step.id };
  }
  const follow = prev.next?.[0];
  if (follow) step.next = [follow];
  prev.next = [step.id];
  d.nodes.splice(d.nodes.indexOf(prev) + 1, 0, step);
  return { def: d, id: step.id };
}

export const canRemove = (def: Definition, id: string): boolean => {
  const n = def.nodes.find((x) => x.id === id);
  return !!n && !splits(n);
};

/** The step goes, and whatever led to it now leads to what it led to. */
export function removeStep(def: Definition, id: string): Definition {
  if (!canRemove(def, id)) return def;
  const d = structuredClone(def);
  const after = d.nodes.find((n) => n.id === id)?.next?.[0] ?? '';
  const swap = (to: string): string => (to === id ? after : to);
  d.nodes = d.nodes.filter((n) => n.id !== id);
  for (const n of d.nodes) {
    if (n.next) n.next = n.next.map(swap).filter((x) => x !== '');
    /* a path with nothing left on it goes: the server refuses a pointer to nothing, and takes the step's own next instead */
    if (n.branches) n.branches = n.branches.map((b) => ({ ...b, to: swap(b.to) })).filter((b) => b.to !== '');
    if (n.onError?.route === id) delete n.onError.route;
  }
  if (d.start) d.start = d.start.map(swap).filter((x) => x !== '');
  return d;
}

/** One place earlier (-1) or later (+1) along its line, or null when it can not go that way. */
export function moveStep(def: Definition, id: string, by: -1 | 1): Definition | null {
  const d = structuredClone(def);
  const step = d.nodes.find((n) => n.id === id);
  if (!step || splits(step)) return null;
  const first = by === -1 ? d.nodes.find((n) => !splits(n) && n.next?.[0] === id) : step;
  const second = by === -1 ? step : d.nodes.find((n) => n.id === step.next?.[0]);
  if (!first || !second || splits(first) || splits(second)) return null;
  /* a step something else also leads to (where two paths come together) stays: trading it would put one path's step on the other */
  const alsoLed = d.start?.includes(second.id) || d.nodes.some((n) => n !== first && (n.next?.includes(second.id) || n.branches?.some((b) => b.to === second.id) || n.onError?.route === second.id));
  if (alsoLed || (first.next?.length ?? 0) > 1) return null;
  /* the two trade places: what led to the first now leads to the second */
  const swap = (to: string): string => (to === first.id ? second.id : to);
  for (const n of d.nodes) {
    if (n === first || n === second) continue;
    if (n.next) n.next = n.next.map(swap);
    if (n.branches) n.branches = n.branches.map((b) => ({ ...b, to: swap(b.to) }));
    if (n.onError?.route) n.onError.route = swap(n.onError.route);
  }
  if (d.start) d.start = d.start.map(swap);
  const rest = second.next ?? [];
  second.next = [first.id];
  first.next = rest;
  const a = d.nodes.indexOf(first);
  const b = d.nodes.indexOf(second);
  d.nodes[a] = second;
  d.nodes[b] = first;
  return d;
}
