// How often an agent finds the right tool from a person's words: for each request in requests.ts, is one of its tools listed from the start or among the first five that tool_search returns. No model
// is called, so the number is the same every run.  node scripts/tool-discovery/find.ts [--misses] [--unseen]
import { readFileSync } from "node:fs";
import { searchTools } from "../../agent/src/tools/access.ts";
import { buildCatalog, offerable, parseDefaultTools } from "../../agent/src/tools/catalog.ts";
import type { AgentToolRow, McpToolRow, RegistryCapRow } from "../../agent/src/tools/types.ts";
import { REQUESTS, type Request } from "./requests.ts";
import { UNSEEN } from "./requests-unseen.ts";

const read = (rel: string): string => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

export interface Score {
  asked: number;
  inFirstFive: number;
  searchOnly: number;
  misses: { ask: string; wanted: string[]; got: string[] }[];
  /** Requests no agent tool exists for at all. */
  noTool: string[];
}

export function score(requests: readonly Request[] = REQUESTS): Score {
  const reg = JSON.parse(read("generated/registry.json")) as { capabilities: RegistryCapRow[]; agentTools: AgentToolRow[] };
  const mcp = (JSON.parse(read("generated/mcp-tools.json")) as { tools: McpToolRow[] }).tools;
  const catalog = offerable(buildCatalog(reg.capabilities, mcp, reg.agentTools), () => false);
  const listed = parseDefaultTools(read("docs/frozen/agent-tools.md"));
  const searchable = catalog.all.filter((t) => !listed.has(t.name));
  const out: Score = { asked: requests.length, inFirstFive: 0, searchOnly: 0, misses: [], noTool: [] };
  for (const [ask, tools] of requests) {
    const wanted = tools.split(" ");
    // a name that is no tool can never be found
    const real = wanted.filter((n) => catalog.byName(n) !== undefined);
    if (real.length === 0) {
      out.noTool.push(ask);
      continue;
    }
    // the ranking over everything, as if nothing were listed from the start: the harder number
    const all = searchTools(catalog.all, ask, 5).map((t) => t.name);
    if (all.some((n) => real.includes(n))) out.searchOnly++;
    const got = searchTools(searchable, ask, 5).map((t) => t.name);
    if (real.some((n) => listed.has(n)) || got.some((n) => real.includes(n))) out.inFirstFive++;
    else out.misses.push({ ask, wanted: real, got });
  }
  return out;
}

if (process.argv[1]?.endsWith("tool-discovery/find.ts")) {
  const s = score(process.argv.includes("--unseen") ? UNSEEN : REQUESTS);
  console.log(`right tool in reach: ${s.inFirstFive}/${s.asked} (listed or first five); by search alone: ${s.searchOnly}/${s.asked}`);
  if (s.noTool.length > 0) console.log(`no agent tool at all: ${s.noTool.join("; ")}`);
  if (process.argv.includes("--misses")) for (const m of s.misses) console.log(`- ${m.ask} | wanted ${m.wanted.slice(0, 3).join(" ")} | got ${m.got.join(" ")}`);
}
