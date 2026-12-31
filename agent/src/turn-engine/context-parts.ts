// How much of a turn each part of the context takes, measured where the turn is handed to the engine: the sections, the messages and the tool results.
// Sizes only, never words: the names of the items are fixed here, so nothing a viewer may not open can be in them.
import type { TurnInput } from "./types.ts";
import type { SectionId } from "./context.ts";
import { recallText } from "./recall.ts";

export type PartId = "vyre" | "memory" | "project" | "summary" | "talk" | "results";

export interface ContextParts {
  /** The number of the newest message the turn read. */
  seq: number;
  /** Tokens of each part, and within a part of each item; an item with no name of its own is "". */
  sizes: Partial<Record<PartId, Record<string, number>>>;
}

const WHO = "Who the agent is";
const PLACE = "Where it is and what goes on there";
const MEMORY = "What it remembers";

const SECTIONS: Readonly<Record<SectionId, readonly [PartId, string]>> = {
  identity: ["vyre", WHO],
  rules: ["vyre", "How it works here"],
  can: ["vyre", "What it may do here"],
  yours: ["vyre", "How you work"],
  about: ["vyre", "About Vyre"],
  where: ["vyre", PLACE],
  room: ["vyre", PLACE],
  running: ["vyre", PLACE],
  person: ["vyre", PLACE],
  here: ["vyre", PLACE],
  parent: ["vyre", PLACE],
  handoff: ["vyre", PLACE],
  screen: ["vyre", PLACE],
  focus: ["vyre", PLACE],
  now: ["vyre", PLACE],
  waiting: ["vyre", PLACE],
  memory: ["memory", MEMORY],
  skills: ["memory", "Skills"],
  project: ["project", "The project"],
  task: ["project", "The task"],
  goal: ["project", "The goal"],
  threads: ["project", "Other chats"],
  digest: ["project", "Other work"],
  earlier: ["summary", ""],
  compacted: ["summary", ""],
  recent: ["talk", ""],
  results: ["results", ""],
};

/** About four characters to a token. The total a turn shows is the provider's own count; this only splits it. */
export const tokensOf = (text: string): number => Math.ceil(text.length / 4);

function add(into: ContextParts, part: PartId, item: string, text: string): void {
  if (text === "") return;
  const items = (into.sizes[part] ??= {});
  items[item] = (items[item] ?? 0) + tokensOf(text);
}

export function measureParts(input: TurnInput): ContextParts {
  const out: ContextParts = { seq: input.trigger?.threadSeq ?? input.history.at(-1)?.threadSeq ?? 0, sizes: {} };
  for (const s of input.context?.sections ?? []) add(out, SECTIONS[s.id][0], SECTIONS[s.id][1], s.text);
  if (input.recall) add(out, "memory", MEMORY, recallText(input.recall));
  // the message asked about is usually the last of the history, so it is counted once
  const said = new Map([...input.history, ...(input.waiting ?? []), ...(input.trigger ? [input.trigger] : [])].map((m) => [m.id, m.body]));
  add(out, "talk", "", [...said.values()].join("\n"));
  return out;
}

/** A tool result the turn read, added to what it was measured at. */
export function addResult(parts: ContextParts | undefined, content: unknown): void {
  if (!parts || content === undefined) return;
  add(parts, "results", "", typeof content === "string" ? content : (JSON.stringify(content) ?? ""));
}

/** The same for a tool the program ran itself, which says only how long the answer was. A helper's own tools are not in this context. */
export function addOwnResult(parts: ContextParts | undefined, payload: unknown): void {
  const p = payload as { chars?: unknown; parent?: unknown } | undefined;
  if (!parts || p?.parent !== undefined || typeof p?.chars !== "number") return;
  const items = (parts.sizes.results ??= {});
  items[""] = (items[""] ?? 0) + Math.ceil(p.chars / 4);
}
