// A press on a 2.0 screen reaches the server through data.act(name): a name no surface maps is refused, and the press does nothing. This lists those names, per surface.
//   node scripts/said-acts.ts           print them
//   node scripts/said-acts.ts --write   write scripts/said-acts-baseline.json (the list may only get shorter)
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { LiveMaps } from "../ui/src/v2/provider/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const BASELINE = join(ROOT, "scripts/said-acts-baseline.json");
const SKIPPED = /(\.test\.|\.d\.ts$|\/(tests|harness)\/|(sample|queries|live)\.ts$)/;
/** A local function that takes the name and hands it on: its calls count like data.act. */
const WRAPPER = /(?:const|function)\s+(\w+)\s*(?:=\s*(?:async\s*)?)?\(\s*(\w+)\s*:\s*string\b[^\n]*(?:\n[^\n]*){0,5}?data\.act\(\s*\2\b/g;

/** Every action name written out in these sources. A name built at run time counts by its fixed start, with a "*". */
export function namesIn(sources: readonly string[]): string[] {
  const wrappers = new Set(["data.act", "doAct"]);
  for (const s of sources) for (const m of s.matchAll(WRAPPER)) wrappers.add(m[1] as string);
  const call = new RegExp(`(?<![\\w$])(?:${[...wrappers].map((w) => w.replace(".", "\\.")).join("|")})\\(\\s*(["\x27\x60])([a-z][\\w.-]*)(\\$\\{|\\1)`, "g");
  const found = new Set<string>();
  for (const s of sources) for (const m of s.matchAll(call)) found.add(m[3] === "${" || (m[2] as string).endsWith(".") ? `${m[2]}*` : (m[2] as string));
  return [...found].sort();
}

/** The names with nothing behind them. A built name ("data.*") is fine when some mapped name starts that way. */
export function unmapped(names: readonly string[], mapped: readonly string[]): string[] {
  return names.filter((n) => (n.endsWith("*") ? !mapped.some((m) => m.startsWith(n.slice(0, -1))) : !mapped.includes(n)));
}

const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

export async function deadActs(): Promise<Record<string, string[]>> {
  const base = join(ROOT, "ui/src/v2");
  const out: Record<string, string[]> = {};
  for (const surface of readdirSync(base).sort()) {
    const live = join(base, surface, "live.ts");
    if (surface === "provider" || !existsSync(live)) continue; // provider/live.ts is the shared reader, not a screen
    const mod = (await import(live)) as Record<string, unknown>;
    const all = Object.entries(mod).filter(([k]) => /maps$/i.test(k)).map(([, v]) => v as LiveMaps);
    if (!all.length) throw new Error(`ui/src/v2/${surface}/live.ts exports no maps`);
    const sources = walk(join(base, surface)).filter((f) => f.endsWith(".ts") && !SKIPPED.test(f)).map((f) => readFileSync(f, "utf8"));
    const dead = unmapped(namesIn(sources), all.flatMap((m) => Object.keys(m.act ?? {})));
    if (dead.length) out[surface] = dead;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const now = await deadActs();
  if (process.argv.includes("--write")) writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
  console.log(JSON.stringify(now, null, 2));
}
