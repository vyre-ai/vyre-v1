// What a chat's model is reading, part by part over time: measured as each turn is handed to the engine, and served beside the chat to the Context page.
import { measureParts, type ContextParts, type PartId } from "../../agent/src/turn-engine/context-parts.ts";
import type { EngineSession, OpenSession, TurnInput } from "../../agent/src/turn-engine/types.ts";

/** Sits next to the engine itself, so it measures what the engine is really given. */
export function withContextParts(open: OpenSession): OpenSession {
  return async (spec) => {
    const session = await open(spec);
    if (spec.tools === "none") return session;
    return Object.create(session, {
      send: {
        value: (input: TurnInput) => {
          input.measured?.(measureParts(input));
          return session.send(input);
        },
      },
    }) as EngineSession;
  };
}

export interface ContextMap {
  messages: number[];
  parts: Array<{ id: string; name: string; series: number[]; items?: Array<{ name: string; tokens: number }>; note?: string }>;
  folds?: Array<{ at: number; words: string; folded?: number }>;
  /** how often the chat was folded, also before the first point shown */
  tidied?: number;
  total?: number;
}

/** One finished turn: what was measured, and the size the provider counted. */
export interface ContextPoint {
  parts: ContextParts;
  total: number;
}

const POINTS = 200;

const PARTS: ReadonlyArray<{ id: "own" | PartId; name: string; note?: string }> = [
  { id: "own", name: "The model\u2019s own instructions", note: "Set by the company that makes the model, with its tools. Vyre cannot list what is in it." },
  { id: "vyre", name: "Vyre\u2019s instructions" },
  { id: "memory", name: "Memory and skills" },
  { id: "project", name: "Project, task and goal" },
  { id: "summary", name: "Summary of older messages", note: "What Vyre kept of the messages it folded. The messages are all still in the chat." },
  { id: "talk", name: "Messages", note: "What you and the agents wrote since then." },
  { id: "results", name: "Files and results", note: "What tools answered and what files said." },
];

const sum = (v: Iterable<number>): number => {
  let n = 0;
  for (const x of v) n += x;
  return n;
};

/** The parts of one point, never more than the provider counted: what cannot be named is the model's own. */
function split(p: ContextPoint): { sizes: Record<string, number>; scale: number } {
  const sizes: Record<string, number> = {};
  for (const [id, items] of Object.entries(p.parts.sizes)) sizes[id] = sum(Object.values(items ?? {}));
  const named = sum(Object.values(sizes));
  const scale = named > p.total ? p.total / named : 1;
  for (const id of Object.keys(sizes)) sizes[id] = Math.floor((sizes[id] ?? 0) * scale);
  sizes["own"] = Math.max(0, p.total - sum(Object.values(sizes)));
  return { sizes, scale };
}

/**
 * A turn is measured with its own tool results only, but the engine\u2019s session still holds what tools answered in earlier replies. They stay counted until the chat is folded (the summary grew),
 * or until the provider counts so much less than before that the session cannot hold them any more (a new session, or a compaction of its own).
 */
function carried(all: readonly ContextPoint[]): ContextPoint[] {
  let kept = 0;
  return all.map((p, i) => {
    const was = all[i - 1];
    const folded = was !== undefined && sum(Object.values(p.parts.sizes.summary ?? {})) > sum(Object.values(was.parts.sizes.summary ?? {}));
    if (folded || (was !== undefined && p.total < was.total - kept / 2)) kept = 0;
    kept += sum(Object.values(p.parts.sizes.results ?? {}));
    return kept > 0 ? { total: p.total, parts: { seq: p.parts.seq, sizes: { ...p.parts.sizes, results: { "": kept } } } } : p;
  });
}

const k = (n: number): string => (n < 1000 ? String(n) : `${Math.round(n / 1000)}k`);

export function contextMapOf(turns: readonly ContextPoint[]): ContextMap | undefined {
  if (!turns.length) return undefined;
  const all = carried(turns);
  const points = all.slice(-POINTS);
  const every = all.map(split);
  const shown = every.slice(-points.length);
  const folds: NonNullable<ContextMap["folds"]> = [];
  let folded = 0;
  let tidied = 0;
  // a fold is where a summary grew and the talk and results under it fell away
  for (let i = 1; i < every.length; i += 1) {
    const was = every[i - 1]!.sizes;
    const is = every[i]!.sizes;
    const gone = (was["talk"] ?? 0) + (was["results"] ?? 0) - (is["talk"] ?? 0) - (is["results"] ?? 0);
    if ((is["summary"] ?? 0) <= (was["summary"] ?? 0) || gone <= 0) continue;
    folded += gone;
    tidied += 1;
    const at = i - (every.length - shown.length);
    if (at >= 0)
      folds.push({ at, folded: gone, words: `At message ${all[i]!.parts.seq} Vyre folded the older messages: ${k(gone)} became a ${k(is["summary"] ?? 0)} summary. You can still read them above.` });
  }
  const last = points.at(-1)!;
  const parts = PARTS.flatMap((part) => {
    const series = shown.map((s) => s.sizes[part.id] ?? 0);
    if (!series.some((v) => v > 0)) return [];
    const items = Object.entries(part.id === "own" ? {} : (last.parts.sizes[part.id] ?? {}))
      .filter(([name]) => name !== "")
      .map(([name, tokens]) => ({ name, tokens: Math.floor(tokens * shown.at(-1)!.scale) }));
    return [{ id: part.id, name: part.name, series, ...(items.length ? { items } : {}), ...(part.note ? { note: part.note } : {}) }];
  });
  return {
    messages: points.map((p) => p.parts.seq),
    parts,
    ...(folds.length ? { folds } : {}),
    ...(folded ? { tidied, total: last.total + folded } : {}),
  };
}
