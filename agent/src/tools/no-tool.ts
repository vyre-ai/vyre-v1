// Ticket 24: an agent that searches for something it has no tool for is told so, with the written reason (packages/contracts/src/mcp-coverage.ts), instead of being handed the nearest unrelated tools and left
// to guess. It says why and names no tool: nothing here lets anybody do anything.
import { registry } from "../../../generated/registry.ts";
import { noToolReason } from "../../../packages/contracts/src/mcp-coverage.ts";
import { words } from "./search.ts";
import type { ToolDef } from "./types.ts";

// reasons that only say nobody needs it: they tell a person nothing, so they are not passed on
const PLUMBING = /^(A reading no agent needs|App plumbing|Plumbing|The app's own|Done by the system)/i;

/** How well an action answers what was asked: its name counts three times its other words, as in the tool search. */
function score(asked: readonly string[], name: string, rest: string): { named: number; total: number } {
  const n = new Set(words(name));
  const r = new Set(words(rest));
  let named = 0;
  let total = 0;
  for (const w of asked) {
    if (n.has(w)) {
      named++;
      total += 3;
    } else if (r.has(w)) total += 1;
  }
  return { named, total };
}

const HINT =
  "There is no tool for these, and each says why. If the reason names a tool, use that one. If not, tell the person why and what they can do themselves, and do not look for a way round. If none of them is what you meant, ignore them.";

const CAPS: readonly string[] = (registry as unknown as { capabilities: ReadonlyArray<{ name: string }> }).capabilities.map((c) => c.name);

export interface NoTool {
  action: string;
  why: string;
}

/** Up to two actions with no tool that answer the words better than any tool found. */
export function noToolFor(query: string, found: readonly ToolDef[], caps: readonly string[]): NoTool[] {
  const asked = [...new Set(words(query))];
  const best = Math.max(0, ...found.map((t) => score(asked, t.name, `${t.toolset} ${t.summary}`).total));
  const hits: Array<NoTool & { s: number }> = [];
  for (const cap of caps) {
    const why = noToolReason(cap);
    if (why === null || PLUMBING.test(why)) continue;
    const { named, total } = score(asked, cap, why);
    if (named > 0 && total >= 4 && total > best) hits.push({ action: cap, why, s: total });
  }
  hits.sort((a, b) => b.s - a.s || a.action.length - b.action.length);
  return hits.slice(0, 2).map(({ action, why }) => ({ action, why }));
}

/** What a tool search adds to its answer: nothing for an ordinary request, so nothing is paid for it. */
export function noToolAnswer(query: string, found: readonly ToolDef[]): { noTool?: NoTool[]; noToolHint?: string } {
  const none = noToolFor(query, found, CAPS);
  return none.length === 0 ? {} : { noTool: none, noToolHint: HINT };
}
