#!/usr/bin/env node
// The kernel's size line (K1's guard, DESIGN-kernel 0.6 item 7). Prints the source line count of kernel/src (tests and
// conformance are not counted) so every build shows it. With --check it fails when the count is above the cap recorded in
// kernel/size-cap.json; the cap may only be raised in a commit that adds a written reason to that file.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface SizeReport {
  files: number;
  lines: number;
  code: number;
  byFolder: Record<string, number>;
}

const SOURCE = /\.(?:m?js|cjs|tsx?)$/;

/** Code lines: not blank, not a line that holds only a comment. A block comment is skipped whole. */
export function codeLines(src: string): number {
  let n = 0;
  let inBlock = false;
  for (const raw of src.split("\n")) {
    let line = raw.trim();
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end < 0) continue;
      inBlock = false;
      line = line.slice(end + 2).trim();
    }
    if (line === "" || line.startsWith("//")) continue;
    if (line.startsWith("/*")) {
      if (!line.includes("*/")) inBlock = true;
      else if (line.slice(line.indexOf("*/") + 2).trim() === "") continue;
      else n++;
      continue;
    }
    n++;
  }
  return n;
}

function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "generated") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (SOURCE.test(e.name) && !/\.test\.[a-z]+$/.test(e.name)) out.push(p);
  }
}

export function measure(root: string): SizeReport {
  const base = join(root, "kernel/src");
  const files: string[] = [];
  walk(base, files);
  const rep: SizeReport = { files: files.length, lines: 0, code: 0, byFolder: {} };
  for (const f of files.sort()) {
    const text = readFileSync(f, "utf8");
    const rel = f.slice(base.length + 1);
    const folder = rel.includes("/") ? rel.slice(0, rel.indexOf("/")) : ".";
    const c = codeLines(text);
    rep.lines += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    rep.code += c;
    rep.byFolder[folder] = (rep.byFolder[folder] ?? 0) + c;
  }
  return rep;
}

function main(): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const rep = measure(root);
  console.log(`kernel size: ${rep.code} code lines (${rep.lines} total) in ${rep.files} files under kernel/src`);
  for (const [k, v] of Object.entries(rep.byFolder).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(12)} ${v}`);
  if (!process.argv.includes("--check")) return 0;
  const capPath = join(root, "kernel/size-cap.json");
  if (!existsSync(capPath)) {
    console.error("kernel/size-cap.json is missing");
    return 1;
  }
  const cap = JSON.parse(readFileSync(capPath, "utf8")) as { code: number; history?: Array<{ code: number; reason: string }> };
  if (rep.code > cap.code) {
    console.error(`kernel grew: ${rep.code} code lines, cap ${cap.code}. Raise the cap in kernel/size-cap.json with a written reason, or shrink the kernel.`);
    return 1;
  }
  console.log(`within the cap of ${cap.code}`);
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) process.exit(main());
