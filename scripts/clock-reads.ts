#!/usr/bin/env node
// Direct reads of the system clock, counted per top-level folder (K10, DESIGN-kernel 0.6 item 5). Product code only: test
// files and test folders are not counted. Counted: Date.now, new Date() with no argument, performance.now, setTimeout and
// setInterval (a timer is how work is scheduled; the count cannot tell a UI delay from a scheduler, so it is an upper bound).
// The baseline is scripts/clock-baseline.json. --check fails when any folder is above its baseline, or a new folder has any;
// --write rewrites the baseline (use it only after a count went down). The one clock is kernel/src/clock.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = /\.(?:m?js|cjs|tsx?|jsx)$/;
const TESTISH = /(?:\.test\.|\.spec\.|\.bench\.|(?:^|\/)(?:tests?|__tests__|e2e|fixtures|spikes|shots-evidence|node_modules|generated|vendor|public)\/)/;
const PATTERNS: Record<string, RegExp> = {
  "Date.now": /\bDate\.now\b/g,
  "new Date()": /\bnew\s+Date\(\s*\)/g,
  "performance.now": /\bperformance\.now\b/g,
  setTimeout: /\bsetTimeout\s*\(/g,
  setInterval: /\bsetInterval\s*\(/g,
};
/** The clock module itself is the one place allowed to read the system. */
const OWNER = /^kernel\/src\/clock\//;

export interface Counts {
  total: Record<string, number>;
  byFolder: Record<string, Record<string, number>>;
}

function strip(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

export function countReads(files: Record<string, string>): Counts {
  const byFolder: Record<string, Record<string, number>> = {};
  for (const [file, src] of Object.entries(files)) {
    if (!SOURCE.test(file) || TESTISH.test(file) || OWNER.test(file)) continue;
    const text = strip(src);
    const top = file.includes("/") ? file.slice(0, file.indexOf("/")) : ".";
    for (const [name, re] of Object.entries(PATTERNS)) {
      const n = [...text.matchAll(re)].length;
      if (n === 0) continue;
      const f = (byFolder[top] ??= {});
      f[name] = (f[name] ?? 0) + n;
    }
  }
  const total: Record<string, number> = {};
  for (const [folder, kinds] of Object.entries(byFolder)) total[folder] = Object.values(kinds).reduce((a, b) => a + b, 0);
  return { total: Object.fromEntries(Object.entries(total).sort()), byFolder: Object.fromEntries(Object.entries(byFolder).sort()) };
}

/** Folders above their baseline (a folder missing from the baseline has a baseline of 0). */
export function overBaseline(now: Record<string, number>, base: Record<string, number>): string[] {
  const out: string[] = [];
  for (const [folder, n] of Object.entries(now)) if (n > (base[folder] ?? 0)) out.push(`${folder}: ${n} reads, baseline ${base[folder] ?? 0}`);
  return out;
}

function readTree(root: string): Record<string, string> {
  const r = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error((r.stderr || "git ls-files failed").trim());
  const files: Record<string, string> = {};
  for (const f of r.stdout.split("\n")) if (f && SOURCE.test(f) && !TESTISH.test(f) && existsSync(resolve(root, f))) files[f] = readFileSync(resolve(root, f), "utf8");
  return files;
}

/** The test calls this directly: a second program started for it now and then never ended, and a good join went red. */
export function main(args: readonly string[]): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const counts = countReads(readTree(root));
  const path = resolve(root, "scripts/clock-baseline.json");
  const sum = Object.values(counts.total).reduce((a, b) => a + b, 0);
  for (const [k, v] of Object.entries(counts.total).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(12)} ${v}`);
  console.log(`direct clock reads: ${sum}`);
  if (args.includes("--write")) {
    writeFileSync(path, `${JSON.stringify({ _comment: "Direct reads of the system clock per top-level folder, product code only (scripts/clock-reads.ts). May only go down; the one clock is kernel/src/clock.", total: counts.total, byFolder: counts.byFolder }, null, 2)}\n`);
    console.log("baseline written");
    return 0;
  }
  if (!args.includes("--check")) return 0;
  const base = JSON.parse(readFileSync(path, "utf8")) as { total: Record<string, number> };
  const over = overBaseline(counts.total, base.total);
  if (over.length === 0) return (console.log("clock reads: not above the baseline"), 0);
  for (const o of over) console.error(`clock reads grew: ${o}`);
  return 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) process.exit(main(process.argv));
